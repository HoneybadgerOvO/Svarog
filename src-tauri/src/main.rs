#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod afsim_doe;
mod afsim_library;
mod afsim_validator;
mod win_dialogs;

use afsim_doe::{
    cancel_doe_impl, export_doe_experiment_impl, run_doe_experiment_impl, DoeCaseInput,
    DoeCaseResult,
};
use afsim_library::{scan_library_directories, AfsimLibraryItem};
use afsim_validator::{validate_afsim_files, AfsimValidationResult};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

#[derive(Debug, Serialize, Deserialize, Clone)]
struct SvarogConfig {
    mission_exe_path: String,
    #[serde(default)]
    warlock_exe_path: String,
    library_paths: Vec<String>,
    last_output_dir: String,
    #[serde(default)]
    recent_projects: Vec<String>,
}

impl Default for SvarogConfig {
    fn default() -> Self {
        Self {
            mission_exe_path: String::new(),
            warlock_exe_path: String::new(),
            library_paths: Vec::new(),
            last_output_dir: String::new(),
            recent_projects: Vec::new(),
        }
    }
}

#[derive(Debug, Serialize)]
struct LoadedAfsimProject {
    project_name: String,
    project_dir: String,
    files: HashMap<String, String>,
}

#[derive(Debug, Serialize)]
struct SaveProjectResult {
    saved_dir: String,
    message: String,
}

#[derive(Debug, Serialize)]
struct AfsimRunResult {
    ok: bool,
    exit_code: i32,
    command: String,
    stdout: String,
    stderr: String,
    output_files: Vec<String>,
}

#[derive(Debug, Serialize)]
struct LaunchWarlockResult {
    ok: bool,
    pid: u32,
    command: String,
    message: String,
}

fn svarog_root() -> PathBuf {
    if let Ok(cur) = std::env::current_dir() {
        for anc in cur.ancestors() {
            if anc.join("src-tauri").is_dir() && anc.join("package.json").is_file() {
                return anc.to_path_buf();
            }
            if anc.join("Svarog").join("package.json").is_file() {
                return anc.join("Svarog");
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors() {
            if anc.join("src-tauri").is_dir() && anc.join("package.json").is_file() {
                return anc.to_path_buf();
            }
            if anc.join("projects").is_dir() && anc.join("behaviors").is_dir() {
                return anc.to_path_buf();
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn sanitize_project_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains(':')
    {
        return Err("非法工程名称：不能包含路径分隔符或 ..".to_string());
    }
    Ok(trimmed.to_string())
}

fn sanitize_rel_txt_path(rel: &str) -> Result<PathBuf, String> {
    let clean = rel.replace('\\', "/");
    if clean.is_empty() || !clean.ends_with(".txt") {
        return Err(format!("非法文件名 `{rel}`：仅允许 .txt 文件"));
    }
    let p = Path::new(&clean);
    let mut out = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return Err(format!("非法相对路径 `{rel}`：禁止 .. 或绝对路径")),
        }
    }
    if out.as_os_str().is_empty() {
        return Err(format!("空相对路径 `{rel}`"));
    }
    Ok(out)
}

fn collect_txt_files_recursive(base: &Path, cur: &Path, out: &mut HashMap<String, String>) {
    if let Ok(entries) = fs::read_dir(cur) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() {
                let dname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
                if dname == "output" || dname == "experiments" {
                    continue;
                }
                collect_txt_files_recursive(base, &p, out);
            } else if p.extension().and_then(|s| s.to_str()) == Some("txt") {
                if let Ok(rel) = p.strip_prefix(base) {
                    if let Ok(txt) = fs::read_to_string(&p) {
                        let key = rel.to_string_lossy().replace('\\', "/");
                        out.insert(key, txt);
                    }
                }
            }
        }
    }
}

#[tauri::command]
fn list_afsim_projects() -> Result<Vec<String>, String> {
    let dir = svarog_root().join("projects");
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() && p.join("main.txt").is_file() {
                if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                    out.push(name.to_string());
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

#[tauri::command]
fn load_afsim_project(project_name: String) -> Result<LoadedAfsimProject, String> {
    let safe = sanitize_project_name(&project_name)?;
    let proj_dir = svarog_root().join("projects").join(&safe);
    if !proj_dir.is_dir() {
        return Err(format!("工程目录不存在: {}", proj_dir.display()));
    }
    let mut files = HashMap::new();
    collect_txt_files_recursive(&proj_dir, &proj_dir, &mut files);
    if files.is_empty() {
        return Err(format!("工程目录中未找到 .txt 文件: {}", proj_dir.display()));
    }
    Ok(LoadedAfsimProject {
        project_name: safe,
        project_dir: proj_dir.to_string_lossy().to_string(),
        files,
    })
}

fn collect_external_includes(
    entry_file: &Path,
    search_dirs: &mut Vec<PathBuf>,
    visited: &mut HashSet<PathBuf>,
    root_dir: &Path,
    out: &mut HashMap<String, String>,
) {
    let Ok(canon) = fs::canonicalize(entry_file) else {
        return;
    };
    if !visited.insert(canon.clone()) {
        return;
    }
    if let Some(parent) = canon.parent() {
        if !search_dirs.contains(&parent.to_path_buf()) {
            search_dirs.push(parent.to_path_buf());
        }
    }
    let Ok(content) = fs::read_to_string(&canon) else {
        return;
    };

    let rel_key = canon
        .strip_prefix(root_dir)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| {
            canon
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("external.txt")
                .to_string()
        });
    let key = if canon == fs::canonicalize(root_dir.join(entry_file.file_name().unwrap_or_default())).unwrap_or_default()
        && out.is_empty()
    {
        "main.txt".to_string()
    } else {
        rel_key
    };
    out.insert(key, content.clone());

    for raw in content.lines() {
        let clean = raw.split("//").next().unwrap_or("").split('#').next().unwrap_or("").trim();
        let toks: Vec<&str> = clean.split_whitespace().collect();
        if toks.is_empty() {
            continue;
        }
        let kw = toks[0].to_lowercase();
        if kw == "file_path" && toks.len() >= 2 {
            let fp = toks[1..].join(" ").trim_matches('"').trim_matches('\'').to_string();
            let cand = if Path::new(&fp).is_absolute() {
                PathBuf::from(&fp)
            } else {
                canon.parent().unwrap_or(root_dir).join(&fp)
            };
            if cand.is_dir() && !search_dirs.contains(&cand) {
                search_dirs.push(cand);
            }
        } else if (kw == "include" || kw == "include_once") && toks.len() >= 2 {
            let inc = toks[1..].join(" ").trim_matches('"').trim_matches('\'').to_string();
            let mut target = if Path::new(&inc).is_absolute() {
                PathBuf::from(&inc)
            } else {
                canon.parent().unwrap_or(root_dir).join(&inc)
            };
            if !target.is_file() {
                for dir in search_dirs.iter() {
                    let cand = dir.join(&inc);
                    if cand.is_file() {
                        target = cand;
                        break;
                    }
                }
            }
            if target.is_file() {
                collect_external_includes(&target, search_dirs, visited, root_dir, out);
            }
        }
    }
}

#[tauri::command]
fn load_external_afsim_entry(entry_path: String) -> Result<LoadedAfsimProject, String> {
    let p = PathBuf::from(entry_path.trim());
    if !p.is_file() {
        return Err(format!("找不到入口文件: {}", p.display()));
    }
    let root_dir = p.parent().unwrap_or_else(|| Path::new(".")).to_path_buf();
    let project_name = root_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("external_afsim")
        .to_string();

    let mut files = HashMap::new();
    let mut search_dirs = vec![root_dir.clone()];
    let mut visited = HashSet::new();
    collect_external_includes(&p, &mut search_dirs, &mut visited, &root_dir, &mut files);

    Ok(LoadedAfsimProject {
        project_name,
        project_dir: root_dir.to_string_lossy().to_string(),
        files,
    })
}

fn write_project_files_to_dir(
    target_dir: &Path,
    files: &HashMap<String, String>,
) -> Result<(), String> {
    fs::create_dir_all(target_dir).map_err(|e| format!("创建工程目录失败: {e}"))?;

    let managed = [
        "types/signatures.txt",
        "types/sensors.txt",
        "types/weapons.txt",
        "types/platform_types.txt",
        "forces/neutral_platforms.txt",
    ];
    for m in managed {
        if !files.contains_key(m) {
            let stale = target_dir.join(m);
            if stale.is_file() {
                let _ = fs::remove_file(stale);
            }
        }
    }

    for (rel, content) in files {
        let rel_path = sanitize_rel_txt_path(rel)?;
        let full = target_dir.join(rel_path);
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建子目录失败: {e}"))?;
        }
        fs::write(&full, content)
            .map_err(|e| format!("写入文件 {} 失败: {e}", full.display()))?;
    }
    Ok(())
}

fn resolve_export_target_dir(chosen_dir: &Path, project_name: &str) -> PathBuf {
    let dir_name = chosen_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if dir_name.eq_ignore_ascii_case(project_name) || chosen_dir.join("main.txt").is_file() {
        chosen_dir.to_path_buf()
    } else {
        chosen_dir.join(project_name)
    }
}

#[tauri::command]
fn load_afsim_project_dir(dir_path: String) -> Result<LoadedAfsimProject, String> {
    let proj_dir = PathBuf::from(dir_path.trim());
    if !proj_dir.is_dir() {
        return Err(format!("选择的工程目录不存在: {}", proj_dir.display()));
    }
    let mut files = HashMap::new();
    collect_txt_files_recursive(&proj_dir, &proj_dir, &mut files);
    if files.is_empty() {
        return Err(format!("所选目录中未找到 .txt 文件: {}", proj_dir.display()));
    }
    let project_name = proj_dir
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("afsim_project")
        .to_string();
    Ok(LoadedAfsimProject {
        project_name,
        project_dir: proj_dir.to_string_lossy().to_string(),
        files,
    })
}

#[tauri::command]
fn save_afsim_project(
    project_name: String,
    files: HashMap<String, String>,
    custom_dir: Option<String>,
) -> Result<SaveProjectResult, String> {
    let safe = sanitize_project_name(&project_name)?;
    let target_dir = match custom_dir {
        Some(d) if !d.trim().is_empty() => resolve_export_target_dir(Path::new(d.trim()), &safe),
        _ => svarog_root().join("projects").join(&safe),
    };
    write_project_files_to_dir(&target_dir, &files)?;
    Ok(SaveProjectResult {
        saved_dir: target_dir.to_string_lossy().to_string(),
        message: format!(
            "已保存 {} 个 AFSIM .txt 文件到 {}",
            files.len(),
            target_dir.display()
        ),
    })
}

#[tauri::command]
fn export_afsim_project_to_dir(
    project_name: String,
    target_dir: String,
    files: HashMap<String, String>,
) -> Result<SaveProjectResult, String> {
    let safe = sanitize_project_name(&project_name)?;
    let trimmed = target_dir.trim();
    if trimmed.is_empty() {
        return Err("导出目标目录不能为空".to_string());
    }
    let final_dir = resolve_export_target_dir(Path::new(trimmed), &safe);
    write_project_files_to_dir(&final_dir, &files)?;
    Ok(SaveProjectResult {
        saved_dir: final_dir.to_string_lossy().to_string(),
        message: format!(
            "已导出 {} 个 AFSIM .txt 文件到 {}",
            files.len(),
            final_dir.display()
        ),
    })
}

#[tauri::command]
fn read_external_txt_file(file_path: String) -> Result<String, String> {
    let p = PathBuf::from(file_path.trim());
    if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("txt")) != Some(true) {
        return Err("仅支持导入 .txt 文件".to_string());
    }
    fs::read_to_string(&p).map_err(|e| format!("读取文件失败 {}: {e}", p.display()))
}

#[tauri::command]
fn write_external_txt_file(file_path: String, content: String) -> Result<String, String> {
    let p = PathBuf::from(file_path.trim());
    let allowed = p
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case("txt") || s.eq_ignore_ascii_case("csv"))
        .unwrap_or(false);
    if !allowed {
        return Err("仅支持导出为 .txt 或 .csv 文件".to_string());
    }
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    fs::write(&p, content).map_err(|e| format!("写入文件失败 {}: {e}", p.display()))?;
    Ok(format!("已保存文件 {}", p.display()))
}

fn extract_owner_hwnd(window: &tauri::Window) -> isize {
    #[cfg(windows)]
    {
        window.hwnd().map(|h| h.0 as isize).unwrap_or(0)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        0
    }
}

#[tauri::command]
async fn pick_folder(
    window: tauri::Window,
    title: String,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    let owner = extract_owner_hwnd(&window);
    let fallback_dir = initial_dir.or_else(|| Some(svarog_root().join("projects").to_string_lossy().to_string()));
    std::thread::spawn(move || win_dialogs::pick_folder_win(owner, title, fallback_dir))
        .join()
        .map_err(|_| "目录选择线程异常终止".to_string())?
}

#[tauri::command]
async fn pick_file(
    window: tauri::Window,
    title: String,
    filter_name: String,
    filter_spec: String,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    let owner = extract_owner_hwnd(&window);
    std::thread::spawn(move || {
        win_dialogs::pick_file_win(owner, title, filter_name, filter_spec, initial_dir)
    })
    .join()
    .map_err(|_| "文件选择线程异常终止".to_string())?
}

#[tauri::command]
async fn save_file_dialog(
    window: tauri::Window,
    title: String,
    default_name: String,
    filter_name: String,
    filter_spec: String,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    let owner = extract_owner_hwnd(&window);
    std::thread::spawn(move || {
        win_dialogs::save_file_win(
            owner,
            title,
            default_name,
            filter_name,
            filter_spec,
            initial_dir,
        )
    })
    .join()
    .map_err(|_| "保存对话框线程异常终止".to_string())?
}

#[tauri::command]
fn open_in_explorer(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    let target = if trimmed.is_empty() {
        svarog_root().join("projects")
    } else {
        let p = PathBuf::from(trimmed);
        if p.is_absolute() {
            p
        } else {
            svarog_root().join(p)
        }
    };
    win_dialogs::open_in_explorer_win(&target.to_string_lossy())
}

#[tauri::command]
fn validate_afsim_project(
    files: HashMap<String, String>,
    external_paths: Vec<String>,
    export_mode: String,
) -> Result<AfsimValidationResult, String> {
    Ok(validate_afsim_files(&files, &external_paths, &export_mode))
}

#[tauri::command]
fn scan_afsim_library(extra_dirs: Vec<String>) -> Result<Vec<AfsimLibraryItem>, String> {
    let root = svarog_root();
    let mut dirs = Vec::new();
    let local_lib = root.join("library");
    if local_lib.is_dir() {
        dirs.push(local_lib.to_string_lossy().to_string());
    }
    let proj_dir = root.join("projects");
    if proj_dir.is_dir() {
        dirs.push(proj_dir.to_string_lossy().to_string());
    }
    for d in extra_dirs {
        let trimmed = d.trim();
        if !trimmed.is_empty() {
            dirs.push(trimmed.to_string());
        }
    }
    Ok(scan_library_directories(&dirs))
}

#[tauri::command]
fn list_behavior_library() -> Result<Vec<String>, String> {
    let dir = svarog_root().join("behaviors");
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.extension().and_then(|s| s.to_str()) == Some("txt") {
                if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                    out.push(name.to_string());
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

#[tauri::command]
fn read_behavior_file(file_name: String) -> Result<String, String> {
    let rel = sanitize_rel_txt_path(&file_name)?;
    if rel.components().count() != 1 {
        return Err("行为树库仅允许单级 .txt 文件名".to_string());
    }
    let target = svarog_root().join("behaviors").join(rel);
    fs::read_to_string(&target).map_err(|e| format!("读取行为树文件失败 {}: {e}", target.display()))
}

#[tauri::command]
fn save_behavior_file(file_name: String, content: String) -> Result<String, String> {
    let rel = sanitize_rel_txt_path(&file_name)?;
    if rel.components().count() != 1 {
        return Err("行为树库仅允许单级 .txt 文件名".to_string());
    }
    let dir = svarog_root().join("behaviors");
    fs::create_dir_all(&dir).map_err(|e| format!("创建 behaviors 目录失败: {e}"))?;
    let target = dir.join(rel);
    fs::write(&target, content).map_err(|e| format!("保存行为树失败 {}: {e}", target.display()))?;
    Ok(format!("已保存行为树 {}", target.display()))
}

#[tauri::command]
fn get_svarog_config() -> Result<SvarogConfig, String> {
    let cfg_path = svarog_root().join("svarog.config.json");
    if !cfg_path.is_file() {
        return Ok(SvarogConfig::default());
    }
    let txt = fs::read_to_string(&cfg_path)
        .map_err(|e| format!("读取 svarog.config.json 失败: {e}"))?;
    serde_json::from_str(&txt).map_err(|e| format!("解析 svarog.config.json 失败: {e}"))
}

#[tauri::command]
fn save_svarog_config(config: SvarogConfig) -> Result<String, String> {
    let cfg_path = svarog_root().join("svarog.config.json");
    let json = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("序列化配置失败: {e}"))?;
    fs::write(&cfg_path, json).map_err(|e| format!("写入配置失败: {e}"))?;
    Ok(format!("配置已保存到 {}", cfg_path.display()))
}

#[tauri::command]
fn run_afsim_mission(
    project_name: String,
    mission_exe: String,
    parse_only: bool,
    project_dir: Option<String>,
) -> Result<AfsimRunResult, String> {
    let safe = sanitize_project_name(&project_name)?;
    let exe_path = PathBuf::from(mission_exe.trim());
    if !exe_path.is_file() {
        return Err(format!("找不到 AFSIM mission 可执行文件: {}", exe_path.display()));
    }
    let proj_dir = match project_dir {
        Some(d) if !d.trim().is_empty() => PathBuf::from(d.trim()),
        _ => svarog_root().join("projects").join(&safe),
    };
    let main_txt = proj_dir.join("main.txt");
    if !main_txt.is_file() {
        return Err(format!("请先保存工程，找不到入口文件: {}", main_txt.display()));
    }
    fs::create_dir_all(proj_dir.join("output")).ok();

    let mut args = Vec::new();
    if parse_only {
        args.push("-list-variables".to_string());
    }
    args.push("main.txt".to_string());

    let cmd_str = format!("\"{}\" {}", exe_path.display(), args.join(" "));
    let mut cmd = Command::new(&exe_path);
    cmd.current_dir(&proj_dir).args(&args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("启动 AFSIM mission 失败: {e}"))?;

    let mut output_files = Vec::new();
    let out_dir = proj_dir.join("output");
    if let Ok(entries) = fs::read_dir(&out_dir) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_file() {
                output_files.push(p.to_string_lossy().to_string());
            }
        }
    }
    output_files.sort();

    Ok(AfsimRunResult {
        ok: out.status.success(),
        exit_code: out.status.code().unwrap_or(-1),
        command: cmd_str,
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        output_files,
    })
}

#[tauri::command]
fn get_svarog_root_path() -> String {
    svarog_root().to_string_lossy().to_string()
}

fn collect_fingerprint_entries(base: &Path, cur: &Path, acc: &mut Vec<String>) {
    if let Ok(entries) = fs::read_dir(cur) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() {
                let dname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
                if dname == "output" || dname == "experiments" {
                    continue;
                }
                collect_fingerprint_entries(base, &p, acc);
            } else if p.extension().and_then(|s| s.to_str()) == Some("txt") {
                if let (Ok(rel), Ok(meta)) = (p.strip_prefix(base), fs::metadata(&p)) {
                    let mtime_ns = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_nanos())
                        .unwrap_or(0);
                    acc.push(format!(
                        "{}:{}:{}",
                        rel.to_string_lossy().replace('\\', "/"),
                        meta.len(),
                        mtime_ns
                    ));
                }
            }
        }
    }
}

#[tauri::command]
fn get_project_dir_fingerprint(dir_path: String) -> Result<String, String> {
    let p = PathBuf::from(dir_path.trim());
    if !p.is_dir() {
        return Err("目录不存在".to_string());
    }
    let mut entries = Vec::new();
    collect_fingerprint_entries(&p, &p, &mut entries);
    entries.sort();
    Ok(entries.join("|"))
}

#[tauri::command]
fn export_doe_experiment(
    project_name: String,
    project_dir: Option<String>,
    exp_name: String,
    design_csv: String,
    cases: Vec<DoeCaseInput>,
) -> Result<String, String> {
    let base_dir = match project_dir {
        Some(d) if !d.trim().is_empty() => PathBuf::from(d.trim()),
        _ => svarog_root().join("projects").join(sanitize_project_name(&project_name)?),
    };
    let out = export_doe_experiment_impl(&base_dir, &exp_name, &design_csv, &cases)?;
    Ok(out.to_string_lossy().to_string())
}

#[tauri::command]
async fn run_doe_experiment(
    app: tauri::AppHandle,
    project_name: String,
    project_dir: Option<String>,
    exp_name: String,
    mission_exe: String,
    max_concurrency: usize,
    blue_names: Vec<String>,
    red_names: Vec<String>,
    design_csv: String,
    factor_headers: Vec<String>,
    cases: Vec<DoeCaseInput>,
    factor_rows: Vec<Vec<String>>,
) -> Result<(String, Vec<DoeCaseResult>), String> {
    let base_dir = match project_dir {
        Some(d) if !d.trim().is_empty() => PathBuf::from(d.trim()),
        _ => svarog_root().join("projects").join(sanitize_project_name(&project_name)?),
    };
    let (exp_dir, res) = run_doe_experiment_impl(
        app,
        base_dir,
        exp_name,
        mission_exe,
        max_concurrency,
        blue_names,
        red_names,
        design_csv,
        factor_headers,
        cases,
        factor_rows,
    )
    .await?;
    Ok((exp_dir.to_string_lossy().to_string(), res))
}

#[tauri::command]
fn cancel_doe_experiment() {
    cancel_doe_impl();
}

#[tauri::command]
fn launch_afsim_warlock(
    project_name: String,
    warlock_exe: Option<String>,
    mission_exe: Option<String>,
    project_dir: Option<String>,
) -> Result<LaunchWarlockResult, String> {
    let explicit = warlock_exe.unwrap_or_default().trim().to_string();
    let exe_path = if !explicit.is_empty() {
        let p = PathBuf::from(&explicit);
        if !p.is_file() {
            return Err(format!("找不到指定的 Warlock 可执行文件: {}", p.display()));
        }
        p
    } else {
        let m = mission_exe.unwrap_or_default().trim().to_string();
        if m.is_empty() {
            return Err("请先配置 warlock.exe 或 mission.exe 路径（工具 → 选择 AFSIM warlock.exe）".to_string());
        }
        let m_path = PathBuf::from(&m);
        let sibling = m_path
            .parent()
            .map(|dir| dir.join("warlock.exe"))
            .unwrap_or_else(|| PathBuf::from("warlock.exe"));
        if !sibling.is_file() {
            return Err(format!(
                "在 mission.exe 同目录下未找到 warlock.exe ({})，请手动选择 warlock.exe",
                sibling.display()
            ));
        }
        sibling
    };

    let safe = sanitize_project_name(&project_name)?;
    let proj_dir = match project_dir {
        Some(d) if !d.trim().is_empty() => PathBuf::from(d.trim()),
        _ => svarog_root().join("projects").join(&safe),
    };
    let main_txt = proj_dir.join("main.txt");
    if !main_txt.is_file() {
        return Err(format!("找不到工程入口文件 {}，请先保存工程", main_txt.display()));
    }
    fs::create_dir_all(proj_dir.join("output")).ok();

    let cmd_str = format!("\"{}\" main.txt", exe_path.display());
    let child = Command::new(&exe_path)
        .current_dir(&proj_dir)
        .arg("main.txt")
        .spawn()
        .map_err(|e| format!("启动 AFSIM Warlock 失败: {e}"))?;
    let pid = child.id();
    Ok(LaunchWarlockResult {
        ok: true,
        pid,
        command: cmd_str,
        message: format!("已启动 AFSIM Warlock 可视化模拟 (PID {pid})，正在加载 {safe}/main.txt"),
    })
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_afsim_projects,
            load_afsim_project,
            load_afsim_project_dir,
            load_external_afsim_entry,
            save_afsim_project,
            export_afsim_project_to_dir,
            read_external_txt_file,
            write_external_txt_file,
            pick_folder,
            pick_file,
            save_file_dialog,
            open_in_explorer,
            validate_afsim_project,
            scan_afsim_library,
            list_behavior_library,
            read_behavior_file,
            save_behavior_file,
            get_svarog_config,
            save_svarog_config,
            run_afsim_mission,
            launch_afsim_warlock,
            get_svarog_root_path,
            get_project_dir_fingerprint,
            export_doe_experiment,
            run_doe_experiment,
            cancel_doe_experiment
        ])
        .run(tauri::generate_context!())
        .expect("error while running Svarog AFSIM Editor");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_export_target_dir_without_duplicating_project_name() {
        let base = Path::new("D:\\AFSIM_Exports");
        assert_eq!(
            resolve_export_target_dir(base, "my_scen"),
            PathBuf::from("D:\\AFSIM_Exports\\my_scen")
        );
        let already_named = Path::new("D:\\AFSIM_Exports\\my_scen");
        assert_eq!(
            resolve_export_target_dir(already_named, "my_scen"),
            PathBuf::from("D:\\AFSIM_Exports\\my_scen")
        );
    }
}

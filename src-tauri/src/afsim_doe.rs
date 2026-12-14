use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::Emitter;

static DOE_CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Deserialize)]
pub struct DoeCaseInput {
    pub case_id: String,
    pub case_index: usize,
    pub seed: u64,
    pub files: HashMap<String, String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct EvtKpiSummary {
    pub blue_losses: usize,
    pub red_losses: usize,
    pub weapon_fired: usize,
    pub weapon_hits: usize,
    pub weapon_missed: usize,
    pub pk_rate: f64,
    pub first_detect_sec: Option<f64>,
    pub total_events: usize,
}

#[derive(Debug, Serialize, Clone)]
pub struct DoeCaseResult {
    pub case_id: String,
    pub case_index: usize,
    pub seed: u64,
    pub ok: bool,
    pub exit_code: i32,
    pub duration_ms: u64,
    pub kpis: EvtKpiSummary,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct DoeProgressPayload {
    pub completed: usize,
    pub total: usize,
    pub case_id: String,
    pub ok: bool,
}

fn sanitize_segment(raw: &str, fallback: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    if clean.is_empty() {
        fallback.to_string()
    } else {
        clean
    }
}

fn sanitize_rel_txt(rel: &str) -> Result<PathBuf, String> {
    let clean = rel.replace('\\', "/");
    if clean.is_empty() || !clean.ends_with(".txt") {
        return Err(format!("非法文件名 `{rel}`"));
    }
    let mut out = PathBuf::new();
    for comp in Path::new(&clean).components() {
        match comp {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return Err(format!("非法路径 `{rel}`")),
        }
    }
    Ok(out)
}

fn write_case_files(case_dir: &Path, files: &HashMap<String, String>) -> Result<(), String> {
    fs::create_dir_all(case_dir.join("output")).map_err(|e| format!("创建 output 目录失败: {e}"))?;
    for (rel, content) in files {
        let rel_path = sanitize_rel_txt(rel)?;
        let full = case_dir.join(rel_path);
        if let Some(par) = full.parent() {
            fs::create_dir_all(par).map_err(|e| format!("创建目录失败: {e}"))?;
        }
        fs::write(&full, content).map_err(|e| format!("写入 {} 失败: {e}", full.display()))?;
    }
    Ok(())
}

pub fn parse_evt_kpis(
    evt_content: &str,
    blue_names: &[String],
    red_names: &[String],
) -> EvtKpiSummary {
    let blue_set: HashSet<&str> = blue_names.iter().map(|s| s.as_str()).collect();
    let red_set: HashSet<&str> = red_names.iter().map(|s| s.as_str()).collect();

    let mut blue_losses = 0usize;
    let mut red_losses = 0usize;
    let mut weapon_fired = 0usize;
    let mut weapon_hits = 0usize;
    let mut weapon_missed = 0usize;
    let mut first_detect_sec: Option<f64> = None;
    let mut total_events = 0usize;

    for raw in evt_content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with("//") {
            continue;
        }
        let toks: Vec<&str> = line.split_whitespace().collect();
        if toks.len() < 2 {
            continue;
        }
        // Typical AFSIM .evt format: `<time_sec> <EVENT_NAME> <platform> ...`
        let time_val = toks[0].parse::<f64>().ok();
        let ev_idx = if time_val.is_some() { 1 } else { 0 };
        let ev = toks.get(ev_idx).copied().unwrap_or("").to_ascii_uppercase();
        if ev.is_empty() {
            continue;
        }
        total_events += 1;

        match ev.as_str() {
            "WEAPON_FIRED" => weapon_fired += 1,
            "WEAPON_HIT" => weapon_hits += 1,
            "WEAPON_MISSED" => weapon_missed += 1,
            "SENSOR_TRACK_INITIATED" => {
                if first_detect_sec.is_none() {
                    if let Some(t) = time_val {
                        first_detect_sec = Some(t);
                    }
                }
            }
            "PLATFORM_DELETED" | "PLATFORM_KILLED" => {
                let plat_tok = toks.get(ev_idx + 1).copied().unwrap_or("");
                if blue_set.contains(plat_tok) || plat_tok.to_ascii_lowercase().starts_with("blue_") {
                    blue_losses += 1;
                } else if red_set.contains(plat_tok) || plat_tok.to_ascii_lowercase().starts_with("red_") {
                    red_losses += 1;
                }
            }
            _ => {}
        }
    }

    let pk_rate = if weapon_fired > 0 {
        weapon_hits as f64 / weapon_fired as f64
    } else {
        0.0
    };

    EvtKpiSummary {
        blue_losses,
        red_losses,
        weapon_fired,
        weapon_hits,
        weapon_missed,
        pk_rate,
        first_detect_sec,
        total_events,
    }
}

pub fn export_doe_experiment_impl(
    base_project_dir: &Path,
    exp_name: &str,
    design_csv: &str,
    cases: &[DoeCaseInput],
) -> Result<PathBuf, String> {
    let safe_exp = sanitize_segment(exp_name, "doe_experiment");
    let exp_dir = base_project_dir.join("experiments").join(&safe_exp);
    let cases_root = exp_dir.join("cases");
    fs::create_dir_all(&cases_root).map_err(|e| format!("创建实验目录失败: {e}"))?;
    fs::write(exp_dir.join("design_matrix.csv"), design_csv)
        .map_err(|e| format!("写入 design_matrix.csv 失败: {e}"))?;

    let mut bat = vec![
        "@echo off".to_string(),
        "if \"%1\"==\"\" (echo Usage: run_all.bat path\\to\\mission.exe & exit /b 1)".to_string(),
        format!("echo Running {} DOE cases for {}...", cases.len(), safe_exp),
    ];

    for c in cases {
        let cid = sanitize_segment(&c.case_id, "case");
        let case_dir = cases_root.join(&cid);
        write_case_files(&case_dir, &c.files)?;
        bat.push(format!("pushd \"cases\\{cid}\" && \"%~1\" main.txt && popd"));
    }

    fs::write(exp_dir.join("run_all.bat"), bat.join("\r\n"))
        .map_err(|e| format!("写入 run_all.bat 失败: {e}"))?;
    Ok(exp_dir)
}

pub fn cancel_doe_impl() {
    DOE_CANCEL_FLAG.store(true, Ordering::SeqCst);
}

pub async fn run_doe_experiment_impl(
    app: tauri::AppHandle,
    base_project_dir: PathBuf,
    exp_name: String,
    mission_exe: String,
    max_concurrency: usize,
    blue_names: Vec<String>,
    red_names: Vec<String>,
    design_csv: String,
    summary_csv_header_factors: Vec<String>,
    cases: Vec<DoeCaseInput>,
    factor_rows: Vec<Vec<String>>,
) -> Result<(PathBuf, Vec<DoeCaseResult>), String> {
    let exe_path = PathBuf::from(mission_exe.trim());
    if !exe_path.is_file() {
        return Err(format!("找不到 mission.exe: {}", exe_path.display()));
    }

    DOE_CANCEL_FLAG.store(false, Ordering::SeqCst);
    let exp_dir = export_doe_experiment_impl(&base_project_dir, &exp_name, &design_csv, &cases)?;
    let cases_root = exp_dir.join("cases");
    let total = cases.len();
    let workers = max_concurrency.max(1).min(16).min(total.max(1));

    let shared_cases = Arc::new(cases);
    let next_idx = Arc::new(AtomicUsize::new(0));
    let completed_cnt = Arc::new(AtomicUsize::new(0));
    let results = Arc::new(Mutex::new(Vec::<DoeCaseResult>::with_capacity(total)));
    let blue_arc = Arc::new(blue_names);
    let red_arc = Arc::new(red_names);
    let exe_arc = Arc::new(exe_path);

    let mut handles = Vec::with_capacity(workers);
    for _ in 0..workers {
        let cases_ref = Arc::clone(&shared_cases);
        let idx_ref = Arc::clone(&next_idx);
        let done_ref = Arc::clone(&completed_cnt);
        let res_ref = Arc::clone(&results);
        let blue_ref = Arc::clone(&blue_arc);
        let red_ref = Arc::clone(&red_arc);
        let exe_ref = Arc::clone(&exe_arc);
        let root_ref = cases_root.clone();
        let app_ref = app.clone();

        handles.push(std::thread::spawn(move || loop {
            if DOE_CANCEL_FLAG.load(Ordering::SeqCst) {
                break;
            }
            let i = idx_ref.fetch_add(1, Ordering::SeqCst);
            if i >= cases_ref.len() {
                break;
            }
            let c = &cases_ref[i];
            let cid = sanitize_segment(&c.case_id, "case");
            let case_dir = root_ref.join(&cid);
            let started = Instant::now();

            let mut cmd = Command::new(exe_ref.as_ref());
            cmd.current_dir(&case_dir).arg("main.txt");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x08000000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }

            let res = match cmd.output() {
                Ok(out) => {
                    let evt_path = case_dir.join("output").join(format!("{cid}.evt"));
                    let evt_txt = fs::read_to_string(&evt_path).unwrap_or_default();
                    let kpis = parse_evt_kpis(&evt_txt, &blue_ref, &red_ref);
                    let ok = out.status.success();
                    let err_msg = if ok {
                        None
                    } else {
                        Some(String::from_utf8_lossy(&out.stderr).trim().to_string())
                    };
                    DoeCaseResult {
                        case_id: cid.clone(),
                        case_index: c.case_index,
                        seed: c.seed,
                        ok,
                        exit_code: out.status.code().unwrap_or(-1),
                        duration_ms: started.elapsed().as_millis() as u64,
                        kpis,
                        error: err_msg,
                    }
                }
                Err(e) => DoeCaseResult {
                    case_id: cid.clone(),
                    case_index: c.case_index,
                    seed: c.seed,
                    ok: false,
                    exit_code: -1,
                    duration_ms: started.elapsed().as_millis() as u64,
                    kpis: EvtKpiSummary {
                        blue_losses: 0,
                        red_losses: 0,
                        weapon_fired: 0,
                        weapon_hits: 0,
                        weapon_missed: 0,
                        pk_rate: 0.0,
                        first_detect_sec: None,
                        total_events: 0,
                    },
                    error: Some(format!("启动失败: {e}")),
                },
            };

            let ok_flag = res.ok;
            if let Ok(mut guard) = res_ref.lock() {
                guard.push(res);
            }
            let done_now = done_ref.fetch_add(1, Ordering::SeqCst) + 1;
            let _ = app_ref.emit(
                "doe-progress",
                DoeProgressPayload {
                    completed: done_now,
                    total: cases_ref.len(),
                    case_id: cid,
                    ok: ok_flag,
                },
            );
        }));
    }

    for h in handles {
        let _ = h.join();
    }

    let mut final_res = results
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    final_res.sort_by_key(|r| r.case_index);

    // Write results_summary.csv
    let mut header = vec!["case_id".to_string(), "seed".to_string()];
    header.extend(summary_csv_header_factors);
    header.extend([
        "ok".to_string(),
        "exit_code".to_string(),
        "duration_ms".to_string(),
        "blue_losses".to_string(),
        "red_losses".to_string(),
        "weapon_fired".to_string(),
        "weapon_hits".to_string(),
        "weapon_missed".to_string(),
        "pk_rate".to_string(),
        "first_detect_sec".to_string(),
        "total_events".to_string(),
    ]);
    let mut csv_lines = vec![header.join(",")];
    let res_by_id: HashMap<&str, &DoeCaseResult> =
        final_res.iter().map(|r| (r.case_id.as_str(), r)).collect();

    for (idx, c) in shared_cases.iter().enumerate() {
        let cid = sanitize_segment(&c.case_id, "case");
        let fvals = factor_rows.get(idx).cloned().unwrap_or_default();
        let mut cols = vec![cid.clone(), c.seed.to_string()];
        cols.extend(fvals);
        if let Some(r) = res_by_id.get(cid.as_str()) {
            cols.push(r.ok.to_string());
            cols.push(r.exit_code.to_string());
            cols.push(r.duration_ms.to_string());
            cols.push(r.kpis.blue_losses.to_string());
            cols.push(r.kpis.red_losses.to_string());
            cols.push(r.kpis.weapon_fired.to_string());
            cols.push(r.kpis.weapon_hits.to_string());
            cols.push(r.kpis.weapon_missed.to_string());
            cols.push(format!("{:.4}", r.kpis.pk_rate));
            cols.push(
                r.kpis
                    .first_detect_sec
                    .map(|v| format!("{v:.2}"))
                    .unwrap_or_default(),
            );
            cols.push(r.kpis.total_events.to_string());
        }
        csv_lines.push(cols.join(","));
    }
    let _ = fs::write(exp_dir.join("results_summary.csv"), csv_lines.join("\n"));

    Ok((exp_dir, final_res))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_afsim_evt_kpis_accurately() {
        let evt = r#"
12.50 SENSOR_TRACK_INITIATED Blue_E2D_C2 Red_J16_CAP
18.20 SENSOR_TRACK_INITIATED Blue_F16C_Lead Red_J16_CAP
25.00 WEAPON_FIRED Blue_F16C_Lead AIM120C_AAM
28.00 WEAPON_FIRED Red_SA10_Battery SA10_SAM
41.50 WEAPON_HIT Blue_F16C_Lead Red_J16_CAP
42.00 PLATFORM_DELETED Red_J16_CAP
55.00 WEAPON_MISSED Red_SA10_Battery Blue_F16C_Lead
60.10 PLATFORM_DELETED Blue_F16CJ_SEAD
"#;
        let blue = vec!["Blue_F16C_Lead".to_string(), "Blue_F16CJ_SEAD".to_string()];
        let red = vec!["Red_J16_CAP".to_string(), "Red_SA10_Battery".to_string()];
        let kpi = parse_evt_kpis(evt, &blue, &red);
        assert_eq!(kpi.blue_losses, 1);
        assert_eq!(kpi.red_losses, 1);
        assert_eq!(kpi.weapon_fired, 2);
        assert_eq!(kpi.weapon_hits, 1);
        assert_eq!(kpi.weapon_missed, 1);
        assert!((kpi.pk_rate - 0.5).abs() < 1e-6);
        assert_eq!(kpi.first_detect_sec, Some(12.5));
        assert_eq!(kpi.total_events, 8);
    }
}

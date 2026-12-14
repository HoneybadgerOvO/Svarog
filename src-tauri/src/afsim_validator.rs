use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(Debug, Serialize)]
pub struct AfsimValidationResult {
    pub ok: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub file_count: usize,
    pub platform_count: usize,
    pub route_count: usize,
    pub zone_count: usize,
    pub behavior_count: usize,
    pub script_count: usize,
    pub include_edges: Vec<(String, String)>,
}

const BLOCK_PAIRS: &[(&str, &str)] = &[
    ("platform", "end_platform"),
    ("platform_type", "end_platform_type"),
    ("route", "end_route"),
    ("zone", "end_zone"),
    ("sensor", "end_sensor"),
    ("weapon", "end_weapon"),
    ("weapon_effects", "end_weapon_effects"),
    ("mover", "end_mover"),
    ("comm", "end_comm"),
    ("processor", "end_processor"),
    ("radar_signature", "end_radar_signature"),
    ("infrared_signature", "end_infrared_signature"),
    ("behavior", "end_behavior"),
    ("behavior_tree", "end_behavior_tree"),
    ("selector", "end_selector"),
    ("sequence", "end_sequence"),
    ("execute", "end_execute"),
    ("event_pipe", "end_event_pipe"),
    ("event_output", "end_event_output"),
    ("transmitter", "end_transmitter"),
    ("receiver", "end_receiver"),
    ("observer", "end_observer"),
    ("script", "end_script"),
    ("script_variables", "end_script_variables"),
];

fn normalize_rel(p: &str) -> String {
    p.replace('\\', "/").trim_start_matches("./").to_string()
}

fn strip_comments(content: &str) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    let mut in_block = false;
    for (idx, raw) in content.lines().enumerate() {
        let mut work = raw.to_string();
        if in_block {
            if let Some(pos) = work.find("*/") {
                work = work[pos + 2..].to_string();
                in_block = false;
            } else {
                continue;
            }
        }
        while let Some(s) = work.find("/*") {
            if let Some(rel_e) = work[s + 2..].find("*/") {
                let e = s + 2 + rel_e;
                work = format!("{} {}", &work[..s], &work[e + 2..]);
            } else {
                work = work[..s].to_string();
                in_block = true;
                break;
            }
        }
        let no_line = work.split("//").next().unwrap_or("");
        let no_hash = no_line.split('#').next().unwrap_or("").trim();
        if !no_hash.is_empty() {
            out.push((idx + 1, no_hash.to_string()));
        }
    }
    out
}

fn is_valid_coord_token(tok: &str) -> bool {
    let low = tok.to_lowercase();
    let trimmed = low.trim_end_matches(|c| matches!(c, 'n' | 's' | 'e' | 'w'));
    if trimmed.is_empty() {
        return false;
    }
    if trimmed.contains(':') {
        let parts: Vec<&str> = trimmed.split(':').collect();
        return parts.len() >= 2 && parts.iter().all(|p| p.parse::<f64>().is_ok());
    }
    trimmed.parse::<f64>().is_ok()
}

fn detect_include_cycle(
    node: &str,
    adj: &HashMap<String, Vec<String>>,
    visiting: &mut HashSet<String>,
    visited: &mut HashSet<String>,
    errors: &mut Vec<String>,
) {
    if visiting.contains(node) {
        errors.push(format!("检测到循环 include 引用: `{node}`"));
        return;
    }
    if visited.contains(node) {
        return;
    }
    visiting.insert(node.to_string());
    if let Some(nexts) = adj.get(node) {
        for nxt in nexts {
            detect_include_cycle(nxt, adj, visiting, visited, errors);
        }
    }
    visiting.remove(node);
    visited.insert(node.to_string());
}

pub fn validate_afsim_files(
    files: &HashMap<String, String>,
    external_paths: &[String],
    export_mode: &str,
) -> AfsimValidationResult {
    let mut errors: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    let norm_files: HashMap<String, String> = files
        .iter()
        .map(|(k, v)| (normalize_rel(k), v.clone()))
        .collect();

    if !norm_files.contains_key("main.txt") {
        errors.push("工程缺少入口文件 `main.txt`".to_string());
    }

    let mut platform_names: HashSet<String> = HashSet::new();
    let mut defined_types: HashSet<String> = HashSet::new();
    let mut defined_routes: HashSet<String> = HashSet::new();
    let mut used_types: Vec<(String, usize, String)> = Vec::new();
    let mut used_routes: Vec<(String, usize, String)> = Vec::new();
    let mut used_commanders: Vec<(String, usize, String)> = Vec::new();

    let mut platform_count = 0usize;
    let mut route_count = 0usize;
    let mut zone_count = 0usize;
    let mut behavior_count = 0usize;
    let mut script_count = 0usize;
    let mut include_edges: Vec<(String, String)> = Vec::new();
    let mut include_adj: HashMap<String, Vec<String>> = HashMap::new();
    let mut file_paths: Vec<String> = Vec::new();

    for p in external_paths {
        if !p.trim().is_empty() {
            file_paths.push(p.trim().to_string());
        }
    }

    // First gather all file_path entries from main.txt
    if let Some(main_txt) = norm_files.get("main.txt") {
        for (_, line) in strip_comments(main_txt) {
            let toks: Vec<&str> = line.split_whitespace().collect();
            if toks.first().map(|s| s.eq_ignore_ascii_case("file_path")).unwrap_or(false)
                && toks.len() >= 2
            {
                let dir = toks[1..].join(" ").trim_matches('"').trim_matches('\'').to_string();
                if dir != "." && !file_paths.contains(&dir) {
                    file_paths.push(dir);
                }
            }
        }
    }

    let mut file_keys: Vec<String> = norm_files.keys().cloned().collect();
    file_keys.sort();

    for fname in &file_keys {
        let content = &norm_files[fname];
        let mut stack: Vec<(&str, usize)> = Vec::new();
        let mut in_platform = false;
        let mut in_platform_type = false;

        for (line_no, line) in strip_comments(content) {
            let toks: Vec<&str> = line.split_whitespace().collect();
            if toks.is_empty() {
                continue;
            }
            let kw = toks[0].to_lowercase();

            // Check include / include_once
            if (kw == "include" || kw == "include_once") && toks.len() >= 2 {
                let raw_target = toks[1..]
                    .join(" ")
                    .trim_matches('"')
                    .trim_matches('\'')
                    .to_string();
                let target = normalize_rel(&raw_target);
                include_edges.push((fname.clone(), target.clone()));
                include_adj
                    .entry(fname.clone())
                    .or_default()
                    .push(target.clone());

                let in_project = norm_files.contains_key(&target);
                let on_disk = Path::new(&raw_target).is_file()
                    || file_paths.iter().any(|dir| Path::new(dir).join(&raw_target).is_file());
                if !in_project && !on_disk {
                    errors.push(format!(
                        "{fname}:{line_no}: include 目标 `{raw_target}` 不存在"
                    ));
                }
                continue;
            }

            // Track open/close blocks. Note: `edit sensor ... end_sensor` / `edit weapon ... end_weapon` / `add processor ... end_processor`
            let effective_open = if kw == "edit" || kw == "add" {
                toks.get(1).map(|s| s.to_lowercase()).unwrap_or_default()
            } else {
                kw.clone()
            };

            if let Some(&(open_kw, _close_kw)) = BLOCK_PAIRS
                .iter()
                .find(|&&(o, _)| o == effective_open)
            {
                // Avoid double-pushing for single-line references like `radar_signature FOO` or `weapon_effects BAR` inside `weapon`
                let is_reference_only = ((open_kw == "radar_signature"
                    || open_kw == "infrared_signature")
                    && (in_platform || in_platform_type))
                    || (open_kw == "weapon_effects"
                        && (stack.iter().any(|(k, _)| *k == "weapon") || toks.len() < 3));
                if !is_reference_only {
                    if open_kw == "platform" {
                        in_platform = true;
                        platform_count += 1;
                        if let Some(pname) = toks.get(1) {
                            if !platform_names.insert((*pname).to_string()) {
                                errors.push(format!("{fname}:{line_no}: 平台名称重复 `{pname}`"));
                            }
                        } else {
                            errors.push(format!("{fname}:{line_no}: platform 缺少名称"));
                        }
                        if let Some(ptype) = toks.get(2) {
                            used_types.push((fname.clone(), line_no, (*ptype).to_string()));
                        } else {
                            errors.push(format!("{fname}:{line_no}: platform 缺少 platform_type"));
                        }
                    } else if open_kw == "platform_type" {
                        in_platform_type = true;
                        if let Some(tname) = toks.get(1) {
                            defined_types.insert((*tname).to_string());
                        }
                    } else if open_kw == "route" {
                        route_count += 1;
                        if let Some(rname) = toks.get(1) {
                            defined_routes.insert((*rname).to_string());
                        }
                    } else if open_kw == "zone" {
                        zone_count += 1;
                    } else if open_kw == "behavior" {
                        behavior_count += 1;
                    } else if open_kw == "execute" || open_kw == "observer" {
                        script_count += 1;
                    }
                    stack.push((open_kw, line_no));
                }
                continue;
            }

            if let Some(&(open_kw, _close_kw)) = BLOCK_PAIRS.iter().find(|&&(_, c)| c == kw) {
                if let Some((top_kw, top_line)) = stack.pop() {
                    if top_kw != open_kw {
                        errors.push(format!(
                            "{fname}:{line_no}: 块结束 `{kw}` 与第 {top_line} 行 `{top_kw}` 不匹配"
                        ));
                    }
                    if top_kw == "platform" {
                        in_platform = false;
                    } else if top_kw == "platform_type" {
                        in_platform_type = false;
                    }
                } else {
                    errors.push(format!("{fname}:{line_no}: 多余的结束关键字 `{kw}`"));
                }
                continue;
            }

            if kw == "use_route" && toks.len() >= 2 {
                used_routes.push((fname.clone(), line_no, toks[1].to_string()));
            } else if kw == "commander" && toks.len() >= 2 && in_platform {
                used_commanders.push((fname.clone(), line_no, toks[1].to_string()));
            } else if kw == "position" && toks.len() >= 3 {
                if !is_valid_coord_token(toks[1]) || !is_valid_coord_token(toks[2]) {
                    errors.push(format!(
                        "{fname}:{line_no}: 非法坐标格式 `{} {}`",
                        toks[1], toks[2]
                    ));
                }
            }
        }

        for (unclosed, uline) in stack {
            errors.push(format!(
                "{fname}:{uline}: `{unclosed}` 缺少对应的 `end_{unclosed}`"
            ));
        }
    }

    // Cycle check starting from main.txt
    if norm_files.contains_key("main.txt") {
        let mut visiting = HashSet::new();
        let mut visited = HashSet::new();
        detect_include_cycle("main.txt", &include_adj, &mut visiting, &mut visited, &mut errors);
    }

    // Cross-file semantic checks
    for (fname, line_no, rname) in used_routes {
        if !defined_routes.contains(&rname) {
            errors.push(format!("{fname}:{line_no}: 引用的航线 `{rname}` 未定义"));
        }
    }

    for (fname, line_no, cmd) in used_commanders {
        if cmd != "SELF" && !platform_names.contains(&cmd) {
            warnings.push(format!(
                "{fname}:{line_no}: 指挥官 `{cmd}` 未在当前平台列表中找到"
            ));
        }
    }

    for (fname, line_no, ptype) in used_types {
        if !defined_types.contains(&ptype) && !ptype.starts_with("WSF_") {
            if export_mode == "standalone_modular" && file_paths.is_empty() {
                errors.push(format!(
                    "{fname}:{line_no}: 独立模式下 platform_type `{ptype}` 未定义"
                ));
            } else {
                warnings.push(format!(
                    "{fname}:{line_no}: platform_type `{ptype}` 假定由外部 AFSIM 库提供"
                ));
            }
        }
    }

    if platform_count == 0 {
        warnings.push("当前场景不包含任何 platform 实例".to_string());
    }

    AfsimValidationResult {
        ok: errors.is_empty(),
        errors,
        warnings,
        file_count: norm_files.len(),
        platform_count,
        route_count,
        zone_count,
        behavior_count,
        script_count,
        include_edges,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_sample_files() -> HashMap<String, String> {
        let mut files = HashMap::new();
        files.insert(
            "main.txt".to_string(),
            "file_path .\ninclude_once types/platform_types.txt\ninclude_once routes/routes.txt\ninclude_once forces/blue_platforms.txt\n".to_string(),
        );
        files.insert(
            "types/platform_types.txt".to_string(),
            "platform_type F16_TYPE WSF_PLATFORM\n  spatial_domain air\n  mover WSF_AIR_MOVER\n  end_mover\nend_platform_type\n".to_string(),
        );
        files.insert(
            "routes/routes.txt".to_string(),
            "route RT_BLUE_1\n  position 24.35n 118.65e altitude 8000 m msl speed 250 m/s\n  position 24.45n 119.15e altitude 8000 m msl speed 250 m/s\n  end_of_path extrapolate\nend_route\n".to_string(),
        );
        files.insert(
            "forces/blue_platforms.txt".to_string(),
            "platform Blue_1 F16_TYPE\n  side blue\n  use_route RT_BLUE_1\nend_platform\n".to_string(),
        );
        files
    }

    #[test]
    fn validates_modular_project_ok() {
        let files = valid_sample_files();
        let res = validate_afsim_files(&files, &[], "standalone_modular");
        assert!(res.ok, "expected ok, got errors: {:?}", res.errors);
        assert_eq!(res.platform_count, 1);
        assert_eq!(res.route_count, 1);
        assert_eq!(res.include_edges.len(), 3);
    }

    #[test]
    fn detects_unclosed_block() {
        let mut files = valid_sample_files();
        files.insert(
            "forces/blue_platforms.txt".to_string(),
            "platform Blue_1 F16_TYPE\n  side blue\n  use_route RT_BLUE_1\n".to_string(),
        );
        let res = validate_afsim_files(&files, &[], "standalone_modular");
        assert!(!res.ok);
        assert!(res.errors.iter().any(|e| e.contains("end_platform")));
    }

    #[test]
    fn detects_missing_include_and_cycle() {
        let mut files = valid_sample_files();
        files.insert(
            "main.txt".to_string(),
            "include_once forces/blue_platforms.txt\ninclude_once missing.txt\n".to_string(),
        );
        files.insert(
            "forces/blue_platforms.txt".to_string(),
            "include_once main.txt\nplatform Blue_1 F16_TYPE\n  side blue\nend_platform\n".to_string(),
        );
        let res = validate_afsim_files(&files, &[], "external_library");
        assert!(!res.ok);
        assert!(res.errors.iter().any(|e| e.contains("missing.txt")));
        assert!(res.errors.iter().any(|e| e.contains("循环 include")));
    }

    #[test]
    fn detects_duplicate_platform_and_missing_route() {
        let mut files = valid_sample_files();
        files.insert(
            "forces/blue_platforms.txt".to_string(),
            "platform Blue_1 F16_TYPE\n  use_route RT_UNKNOWN\nend_platform\nplatform Blue_1 F16_TYPE\n  use_route RT_BLUE_1\nend_platform\n".to_string(),
        );
        let res = validate_afsim_files(&files, &[], "standalone_modular");
        assert!(!res.ok);
        assert!(res.errors.iter().any(|e| e.contains("重复")));
        assert!(res.errors.iter().any(|e| e.contains("RT_UNKNOWN")));
    }

    #[test]
    fn validates_zones_and_detects_unclosed_zone() {
        let mut files = valid_sample_files();
        files.insert(
            "main.txt".to_string(),
            "file_path .\ninclude_once types/platform_types.txt\ninclude_once zones/zones.txt\ninclude_once routes/routes.txt\ninclude_once forces/blue_platforms.txt\n".to_string(),
        );
        files.insert(
            "zones/zones.txt".to_string(),
            "zone CAP_1\n  circular\n  position 24.35n 118.65e\n  maximum_radius 40 km\nend_zone\nzone MEZ_1\n  polygonal\n  point 24.5n 119.5e\n  point 24.5n 120.0e\n  point 24.0n 120.0e\nend_zone\n".to_string(),
        );
        let res = validate_afsim_files(&files, &[], "standalone_modular");
        assert!(res.ok, "expected zones valid, got: {:?}", res.errors);
        assert_eq!(res.zone_count, 2);

        files.insert(
            "zones/zones.txt".to_string(),
            "zone BROKEN\n  circular\n  position 24.35n 118.65e\n".to_string(),
        );
        let bad = validate_afsim_files(&files, &[], "standalone_modular");
        assert!(!bad.ok);
        assert!(bad.errors.iter().any(|e| e.contains("end_zone")));
    }

    #[test]
    fn validates_trigger_scripts_and_script_variables() {
        let mut files = valid_sample_files();
        files.insert(
            "main.txt".to_string(),
            "file_path .\ninclude_once types/platform_types.txt\ninclude_once routes/routes.txt\ninclude_once forces/blue_platforms.txt\ninclude_once scripts/events.txt\n".to_string(),
        );
        files.insert(
            "scripts/events.txt".to_string(),
            "script_variables\n  bool _once = false;\nend_script_variables\nscript void on_wpn()\n  if (!_once) { _once = true; }\nend_script\nobserver\n  enable WEAPON_FIRED on_wpn\nend_observer\nexecute at_interval_of 5 sec\n  writeln(TIME_NOW);\nend_execute\n".to_string(),
        );
        let res = validate_afsim_files(&files, &[], "standalone_modular");
        assert!(res.ok, "expected trigger scripts valid, got: {:?}", res.errors);
        assert!(res.script_count >= 2);
    }
}

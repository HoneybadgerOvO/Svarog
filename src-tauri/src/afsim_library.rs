use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Debug, Serialize, Clone)]
pub struct AfsimLibraryItem {
    pub name: String,
    pub kind: String,
    pub base_type: String,
    pub domain: String,
    pub icon: String,
    pub mover_type: String,
    pub source_file: String,
    pub line_no: usize,
    pub snippet: String,
}

fn strip_line_comment(raw: &str) -> &str {
    let no_slash = raw.split("//").next().unwrap_or("");
    no_slash.split('#').next().unwrap_or("").trim()
}

pub fn parse_library_txt_str(content: &str, source_file: &str) -> Vec<AfsimLibraryItem> {
    let mut items = Vec::new();
    let lines: Vec<&str> = content.lines().collect();
    let mut i = 0usize;

    while i < lines.len() {
        let clean = strip_line_comment(lines[i]);
        let toks: Vec<&str> = clean.split_whitespace().collect();
        if toks.len() >= 2 {
            let head = toks[0].to_lowercase();
            let block_kind = match head.as_str() {
                "platform_type" => Some(("platform_type", "end_platform_type")),
                "sensor" => Some(("sensor", "end_sensor")),
                "weapon" => Some(("weapon", "end_weapon")),
                "radar_signature" | "infrared_signature" => {
                    Some((
                        "signature",
                        if head == "radar_signature" {
                            "end_radar_signature"
                        } else {
                            "end_infrared_signature"
                        },
                    ))
                }
                _ => None,
            };

            if let Some((kind, end_kw)) = block_kind {
                let start_line = i + 1;
                let name = toks[1].to_string();
                let base_type = toks.get(2).map(|s| (*s).to_string()).unwrap_or_default();
                let mut domain = String::new();
                let mut icon = String::new();
                let mut mover_type = String::new();
                let mut snippet_lines = vec![lines[i].to_string()];

                i += 1;
                while i < lines.len() {
                    snippet_lines.push(lines[i].to_string());
                    let inner = strip_line_comment(lines[i]);
                    let itoks: Vec<&str> = inner.split_whitespace().collect();
                    if let Some(ikw) = itoks.first() {
                        let low = ikw.to_lowercase();
                        if low == end_kw {
                            break;
                        }
                        if low == "spatial_domain" && itoks.len() >= 2 {
                            domain = itoks[1].to_lowercase();
                        } else if low == "icon" && itoks.len() >= 2 {
                            icon = itoks[1].to_string();
                        } else if low == "mover" && itoks.len() >= 2 {
                            mover_type = itoks[1].to_string();
                        }
                    }
                    i += 1;
                }

                items.push(AfsimLibraryItem {
                    name,
                    kind: kind.to_string(),
                    base_type,
                    domain,
                    icon,
                    mover_type,
                    source_file: source_file.to_string(),
                    line_no: start_line,
                    snippet: snippet_lines.join("\n"),
                });
            }
        }
        i += 1;
    }

    items
}

fn scan_dir_recursive(dir: &Path, out: &mut Vec<AfsimLibraryItem>, depth: usize) {
    if depth > 6 || !dir.is_dir() {
        return;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() {
                scan_dir_recursive(&p, out, depth + 1);
            } else if p.extension().and_then(|s| s.to_str()) == Some("txt") {
                if let Ok(txt) = fs::read_to_string(&p) {
                    let src = p.to_string_lossy().to_string();
                    out.extend(parse_library_txt_str(&txt, &src));
                }
            }
        }
    }
}

pub fn scan_library_directories(dirs: &[String]) -> Vec<AfsimLibraryItem> {
    let mut out = Vec::new();
    for d in dirs {
        let p = Path::new(d);
        if p.is_dir() {
            scan_dir_recursive(p, &mut out, 0);
        } else if p.is_file() {
            if let Ok(txt) = fs::read_to_string(p) {
                out.extend(parse_library_txt_str(&txt, d));
            }
        }
    }
    out.sort_by(|a, b| a.kind.cmp(&b.kind).then(a.name.cmp(&b.name)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_platform_sensor_weapon_from_txt() {
        let sample = r#"
sensor MY_RADAR WSF_RADAR_SENSOR
  maximum_range 180 km
end_sensor

weapon MY_MISSILE WSF_EXPLICIT_WEAPON
  quantity 6
end_weapon

platform_type F35_CUSTOM WSF_PLATFORM
  spatial_domain air
  icon f-35
  mover WSF_AIR_MOVER
  end_mover
end_platform_type
"#;
        let items = parse_library_txt_str(sample, "lib/sample.txt");
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].kind, "sensor");
        assert_eq!(items[1].kind, "weapon");
        assert_eq!(items[2].kind, "platform_type");
        assert_eq!(items[2].name, "F35_CUSTOM");
        assert_eq!(items[2].domain, "air");
        assert_eq!(items[2].icon, "f-35");
        assert_eq!(items[2].mover_type, "WSF_AIR_MOVER");
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::process::Command;
    use windows::core::{HRESULT, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{
        FileOpenDialog, FileSaveDialog, IFileDialog, IFileOpenDialog, IFileSaveDialog, IShellItem,
        SHCreateItemFromParsingName, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_OVERWRITEPROMPT,
        FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };

    const HR_CANCELLED: HRESULT = HRESULT(0x800704C7u32 as i32);

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    struct ComGuard;
    impl Drop for ComGuard {
        fn drop(&mut self) {
            unsafe {
                CoUninitialize();
            }
        }
    }

    fn init_com() -> Result<ComGuard, String> {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if hr.is_err() {
            return Err(format!("COM 初始化失败: {hr:?}"));
        }
        Ok(ComGuard)
    }

    unsafe fn set_initial_folder(dialog: &IFileDialog, initial_dir: Option<&str>) {
        if let Some(dir) = initial_dir {
            let trimmed = dir.trim();
            if !trimmed.is_empty() && Path::new(trimmed).exists() {
                let wdir = to_wide(trimmed);
                if let Ok(item) = SHCreateItemFromParsingName::<PCWSTR, _, IShellItem>(
                    PCWSTR(wdir.as_ptr()),
                    None,
                ) {
                    let _ = dialog.SetFolder(&item);
                }
            }
        }
    }

    unsafe fn read_result_path(dialog: &IFileDialog) -> Result<Option<String>, String> {
        let item = dialog
            .GetResult()
            .map_err(|e| format!("读取选择结果失败: {e}"))?;
        let ptr = item
            .GetDisplayName(SIGDN_FILESYSPATH)
            .map_err(|e| format!("读取路径失败: {e}"))?;
        let path_str = ptr.to_string().map_err(|e| format!("路径解码失败: {e}"));
        CoTaskMemFree(Some(ptr.as_ptr() as *const _));
        Ok(Some(path_str?))
    }

    pub fn pick_folder_win(
        owner_hwnd: isize,
        title: String,
        initial_dir: Option<String>,
    ) -> Result<Option<String>, String> {
        let _com = init_com()?;
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)
                .map_err(|e| format!("创建资源管理器目录对话框失败: {e}"))?;
            let base: IFileDialog = dialog
                .clone()
                .into();
            let opts = base.GetOptions().unwrap_or_default();
            base.SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)
                .map_err(|e| format!("设置目录选项失败: {e}"))?;
            let wtitle = to_wide(&title);
            let _ = base.SetTitle(PCWSTR(wtitle.as_ptr()));
            set_initial_folder(&base, initial_dir.as_deref());

            let hwnd = HWND(owner_hwnd as *mut _);
            match base.Show(Some(hwnd)) {
                Ok(()) => read_result_path(&base),
                Err(e) if e.code() == HR_CANCELLED => Ok(None),
                Err(e) => Err(format!("打开目录对话框失败: {e}")),
            }
        }
    }

    pub fn pick_file_win(
        owner_hwnd: isize,
        title: String,
        filter_name: String,
        filter_spec: String,
        initial_dir: Option<String>,
    ) -> Result<Option<String>, String> {
        let _com = init_com()?;
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)
                .map_err(|e| format!("创建资源管理器文件对话框失败: {e}"))?;
            let base: IFileDialog = dialog.clone().into();
            let opts = base.GetOptions().unwrap_or_default();
            base.SetOptions(opts | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST)
                .map_err(|e| format!("设置文件选项失败: {e}"))?;

            let wtitle = to_wide(&title);
            let _ = base.SetTitle(PCWSTR(wtitle.as_ptr()));
            set_initial_folder(&base, initial_dir.as_deref());

            let w_fname = to_wide(&filter_name);
            let w_fspec = to_wide(&filter_spec);
            let w_all_name = to_wide("所有文件 (*.*)");
            let w_all_spec = to_wide("*.*");
            let specs = [
                COMDLG_FILTERSPEC {
                    pszName: PCWSTR(w_fname.as_ptr()),
                    pszSpec: PCWSTR(w_fspec.as_ptr()),
                },
                COMDLG_FILTERSPEC {
                    pszName: PCWSTR(w_all_name.as_ptr()),
                    pszSpec: PCWSTR(w_all_spec.as_ptr()),
                },
            ];
            let _ = base.SetFileTypes(&specs);

            let hwnd = HWND(owner_hwnd as *mut _);
            match base.Show(Some(hwnd)) {
                Ok(()) => read_result_path(&base),
                Err(e) if e.code() == HR_CANCELLED => Ok(None),
                Err(e) => Err(format!("打开文件对话框失败: {e}")),
            }
        }
    }

    pub fn save_file_win(
        owner_hwnd: isize,
        title: String,
        default_name: String,
        filter_name: String,
        filter_spec: String,
        initial_dir: Option<String>,
    ) -> Result<Option<String>, String> {
        let _com = init_com()?;
        unsafe {
            let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_ALL)
                .map_err(|e| format!("创建资源管理器保存对话框失败: {e}"))?;
            let base: IFileDialog = dialog.clone().into();
            let opts = base.GetOptions().unwrap_or_default();
            base.SetOptions(opts | FOS_FORCEFILESYSTEM | FOS_OVERWRITEPROMPT)
                .map_err(|e| format!("设置保存选项失败: {e}"))?;

            let wtitle = to_wide(&title);
            let _ = base.SetTitle(PCWSTR(wtitle.as_ptr()));
            let wdef = to_wide(&default_name);
            let _ = base.SetFileName(PCWSTR(wdef.as_ptr()));

            if let Some(ext) = filter_spec.trim().strip_prefix("*.") {
                if !ext.contains('*') && !ext.is_empty() {
                    let wext = to_wide(ext);
                    let _ = base.SetDefaultExtension(PCWSTR(wext.as_ptr()));
                }
            }
            set_initial_folder(&base, initial_dir.as_deref());

            let w_fname = to_wide(&filter_name);
            let w_fspec = to_wide(&filter_spec);
            let w_all_name = to_wide("所有文件 (*.*)");
            let w_all_spec = to_wide("*.*");
            let specs = [
                COMDLG_FILTERSPEC {
                    pszName: PCWSTR(w_fname.as_ptr()),
                    pszSpec: PCWSTR(w_fspec.as_ptr()),
                },
                COMDLG_FILTERSPEC {
                    pszName: PCWSTR(w_all_name.as_ptr()),
                    pszSpec: PCWSTR(w_all_spec.as_ptr()),
                },
            ];
            let _ = base.SetFileTypes(&specs);

            let hwnd = HWND(owner_hwnd as *mut _);
            match base.Show(Some(hwnd)) {
                Ok(()) => read_result_path(&base),
                Err(e) if e.code() == HR_CANCELLED => Ok(None),
                Err(e) => Err(format!("打开保存对话框失败: {e}")),
            }
        }
    }

    pub fn open_in_explorer_win(path: &str) -> Result<(), String> {
        let p = Path::new(path);
        let target = if p.is_file() {
            p.parent().unwrap_or(p)
        } else if p.is_dir() {
            p
        } else if let Some(parent) = p.parent().filter(|par| par.exists()) {
            parent
        } else {
            return Err(format!("路径不存在: {}", p.display()));
        };
        Command::new("explorer.exe")
            .arg(target)
            .spawn()
            .map_err(|e| format!("启动资源管理器失败: {e}"))?;
        Ok(())
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn pick_folder_win(
        _owner_hwnd: isize,
        _title: String,
        _initial_dir: Option<String>,
    ) -> Result<Option<String>, String> {
        Err("原生 Windows 资源管理器对话框仅支持 Windows 平台".to_string())
    }

    pub fn pick_file_win(
        _owner_hwnd: isize,
        _title: String,
        _filter_name: String,
        _filter_spec: String,
        _initial_dir: Option<String>,
    ) -> Result<Option<String>, String> {
        Err("原生 Windows 资源管理器对话框仅支持 Windows 平台".to_string())
    }

    pub fn save_file_win(
        _owner_hwnd: isize,
        _title: String,
        _default_name: String,
        _filter_name: String,
        _filter_spec: String,
        _initial_dir: Option<String>,
    ) -> Result<Option<String>, String> {
        Err("原生 Windows 资源管理器对话框仅支持 Windows 平台".to_string())
    }

    pub fn open_in_explorer_win(_path: &str) -> Result<(), String> {
        Err("资源管理器打开仅支持 Windows 平台".to_string())
    }
}

pub use imp::{open_in_explorer_win, pick_file_win, pick_folder_win, save_file_win};

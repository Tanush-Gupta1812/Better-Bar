#[cfg(windows)]
use std::cell::RefCell;

#[cfg(windows)]
use windows::Win32::{
    Foundation::HWND,
    Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        HBITMAP, HDC, SRCCOPY,
    },
    UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE},
};

#[cfg(windows)]
struct CachedCapture {
    hdc_mem: HDC,
    hbm: HBITMAP,
    w: i32,
    h: i32,
    buf: Vec<u8>,
}

#[cfg(windows)]
impl Drop for CachedCapture {
    fn drop(&mut self) {
        unsafe {
            if !self.hbm.is_invalid() {
                let _ = DeleteObject(self.hbm);
            }
            if !self.hdc_mem.is_invalid() {
                let _ = DeleteDC(self.hdc_mem);
            }
        }
    }
}

#[cfg(windows)]
thread_local! {
    static CAPTURE_CACHE: RefCell<Vec<CachedCapture>> = const { RefCell::new(Vec::new()) };
}

pub fn set_window_capture_excluded(hwnd_raw: isize, excluded: bool) {
    #[cfg(windows)]
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);
        let affinity = if excluded {
            WDA_EXCLUDEFROMCAPTURE
        } else {
            WDA_NONE
        };
        let _ = SetWindowDisplayAffinity(hwnd, affinity);
    }
    #[cfg(not(windows))]
    {
        let _ = (hwnd_raw, excluded);
    }
}

pub fn capture_screen_rect_bgra_packet(x: i32, y: i32, w: i32, h: i32) -> Option<Vec<u8>> {
    #[cfg(windows)]
    unsafe {
        if w <= 0 || h <= 0 || w > 3840 || h > 2160 {
            return None;
        }
        let hdc_screen = GetDC(None);
        if hdc_screen.is_invalid() {
            return None;
        }

        let result = CAPTURE_CACHE.with(|cell| {
            let mut list = cell.borrow_mut();
            let idx = if let Some(pos) = list.iter().position(|c| c.w == w && c.h == h) {
                pos
            } else {
                if list.len() >= 4 {
                    list.remove(0);
                }
                let hdc_mem = CreateCompatibleDC(hdc_screen);
                if hdc_mem.is_invalid() {
                    return None;
                }
                let hbm = CreateCompatibleBitmap(hdc_screen, w, h);
                if hbm.is_invalid() {
                    let _ = DeleteDC(hdc_mem);
                    return None;
                }
                list.push(CachedCapture {
                    hdc_mem,
                    hbm,
                    w,
                    h,
                    buf: vec![0u8; (w * h * 4) as usize],
                });
                list.len() - 1
            };

            let cache = &mut list[idx];
            let old = SelectObject(cache.hdc_mem, cache.hbm);
            let ok = BitBlt(cache.hdc_mem, 0, 0, w, h, hdc_screen, x, y, SRCCOPY).is_ok();

            let mut out = None;
            if ok {
                let mut bmi = BITMAPINFO {
                    bmiHeader: BITMAPINFOHEADER {
                        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: w,
                        biHeight: -h,
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB.0,
                        ..Default::default()
                    },
                    ..Default::default()
                };

                let lines = GetDIBits(
                    cache.hdc_mem,
                    cache.hbm,
                    0,
                    h as u32,
                    Some(cache.buf.as_mut_ptr() as *mut _),
                    &mut bmi,
                    DIB_RGB_COLORS,
                );
                if lines > 0 {
                    // Return raw BGRA bytes directly (swizzled in WebGL shader for zero CPU cost)
                    let mut payload = Vec::with_capacity(8 + cache.buf.len());
                    payload.extend_from_slice(&(w as u32).to_le_bytes());
                    payload.extend_from_slice(&(h as u32).to_le_bytes());
                    payload.extend_from_slice(&cache.buf);
                    out = Some(payload);
                }
            }

            SelectObject(cache.hdc_mem, old);
            out
        });

        ReleaseDC(None, hdc_screen);
        result
    }
    #[cfg(not(windows))]
    {
        let _ = (x, y, w, h);
        None
    }
}

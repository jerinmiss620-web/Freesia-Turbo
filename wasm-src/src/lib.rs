use fancy_regex::{Error as FancyError, RegexBuilder, RuntimeError};
use std::alloc::{alloc as std_alloc, dealloc as std_dealloc, Layout};
use std::fmt::Write;
use std::slice;
use std::sync::atomic::{AtomicUsize, Ordering};

static LAST_RESULT_LEN: AtomicUsize = AtomicUsize::new(0);

#[no_mangle]
pub extern "C" fn alloc(size: usize) -> *mut u8 {
    let n = size.max(1);
    let layout = match Layout::from_size_align(n, 1) {
        Ok(l) => l,
        Err(_) => return std::ptr::null_mut(),
    };
    unsafe { std_alloc(layout) }
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, size: usize) {
    if ptr.is_null() {
        return;
    }
    let n = size.max(1);
    if let Ok(layout) = Layout::from_size_align(n, 1) {
        unsafe { std_dealloc(ptr, layout) };
    }
}

#[no_mangle]
pub extern "C" fn last_result_len() -> usize {
    LAST_RESULT_LEN.load(Ordering::SeqCst)
}

fn return_json(json: &str) -> *mut u8 {
    let bytes = json.as_bytes();
    let ptr = alloc(bytes.len());
    if ptr.is_null() {
        LAST_RESULT_LEN.store(0, Ordering::SeqCst);
        return std::ptr::null_mut();
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
    }
    LAST_RESULT_LEN.store(bytes.len(), Ordering::SeqCst);
    ptr
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out
}

fn build_utf8_to_utf16_map(text: &str) -> Vec<u32> {
    let mut map = vec![0u32; text.len() + 1];
    let mut u16_pos: u32 = 0;
    for (byte_idx, ch) in text.char_indices() {
        map[byte_idx] = u16_pos;
        u16_pos += ch.len_utf16() as u32;
    }
    map[text.len()] = u16_pos;
    map
}

fn build_prefixed_pattern(source: &str, flags: &str) -> String {
    let mut inline = String::new();
    if flags.contains('i') {
        inline.push('i');
    }
    if flags.contains('m') {
        inline.push('m');
    }
    if flags.contains('s') {
        inline.push('s');
    }
    if inline.is_empty() {
        source.to_string()
    } else {
        format!("(?{}){}", inline, source)
    }
}

#[no_mangle]
pub extern "C" fn regex_find_all_json(
    pat_ptr: *const u8,
    pat_len: usize,
    flg_ptr: *const u8,
    flg_len: usize,
    txt_ptr: *const u8,
    txt_len: usize,
    backtrack_limit: usize,
) -> *mut u8 {
    let pat = unsafe {
        if pat_ptr.is_null() {
            ""
        } else {
            match std::str::from_utf8(slice::from_raw_parts(pat_ptr, pat_len)) {
                Ok(s) => s,
                Err(_) => return return_json("{\"status\":\"error\",\"error\":\"invalid utf8 pattern\"}"),
            }
        }
    };
    let flags = unsafe {
        if flg_ptr.is_null() {
            ""
        } else {
            std::str::from_utf8(slice::from_raw_parts(flg_ptr, flg_len)).unwrap_or("")
        }
    };
    let text = unsafe {
        if txt_ptr.is_null() {
            ""
        } else {
            match std::str::from_utf8(slice::from_raw_parts(txt_ptr, txt_len)) {
                Ok(s) => s,
                Err(_) => return return_json("{\"status\":\"error\",\"error\":\"invalid utf8 text\"}"),
            }
        }
    };

    let full_pat = build_prefixed_pattern(pat, flags);
    let limit = backtrack_limit.max(10_000);
    let re = match RegexBuilder::new(&full_pat)
        .backtrack_limit(limit)
        .build()
    {
        Ok(r) => r,
        Err(e) => {
            let msg = format!("{{\"status\":\"error\",\"error\":\"{}\"}}", json_escape(&e.to_string()));
            return return_json(&msg);
        }
    };

    let is_global = flags.contains('g');
    let u16_map = build_utf8_to_utf16_map(text);
    let mut json = String::with_capacity(256);
    json.push_str("{\"status\":\"ok\",\"matches\":[");

    let mut pos: usize = 0;
    let mut count: usize = 0;
    let max_matches: usize = if is_global { 5000 } else { 1 };

    while count < max_matches && pos <= text.len() {
        match re.captures_from_pos(text, pos) {
            Ok(Some(caps)) => {
                let m0 = match caps.get(0) {
                    Some(m) => m,
                    None => break,
                };
                if count > 0 {
                    json.push(',');
                }
                let s16 = u16_map[m0.start()];
                let e16 = u16_map[m0.end()];
                let _ = write!(json, "{{\"s\":{},\"e\":{},\"g\":[", s16, e16);
                for gi in 0..caps.len() {
                    if gi > 0 {
                        json.push(',');
                    }
                    if let Some(gm) = caps.get(gi) {
                        let _ = write!(json, "[{},{}]", u16_map[gm.start()], u16_map[gm.end()]);
                    } else {
                        json.push_str("null");
                    }
                }
                json.push_str("]}");
                count += 1;

                if !is_global {
                    break;
                }
                if m0.end() == m0.start() {
                    if pos >= text.len() {
                        break;
                    }
                    if let Some(ch) = text[pos..].chars().next() {
                        pos += ch.len_utf8();
                    } else {
                        break;
                    }
                } else {
                    pos = m0.end();
                }
            }
            Ok(None) => break,
            Err(FancyError::RuntimeError(RuntimeError::BacktrackLimitExceeded)) => {
                return return_json("{\"status\":\"limit\"}");
            }
            Err(FancyError::RuntimeError(RuntimeError::StackOverflow)) => {
                return return_json("{\"status\":\"limit\"}");
            }
            Err(e) => {
                let msg = format!("{{\"status\":\"error\",\"error\":\"{}\"}}", json_escape(&e.to_string()));
                return return_json(&msg);
            }
        }
    }

    json.push_str("]}");
    return_json(&json)
}

"""Gives the portable build's exe AuraForge's icon and name, using Windows' own resource calls."""
import ctypes as c
import struct
from ctypes import wintypes as w

k = c.WinDLL("kernel32", use_last_error=True)


def api(name, result, *args):
    f = getattr(k, name)
    f.argtypes, f.restype = args, result
    return f


RT_ICON, RT_GROUP_ICON, RT_VERSION = 3, 14, 16
ENGLISH = 0x409
begin = api("BeginUpdateResourceW", w.HANDLE, w.LPCWSTR, w.BOOL)
update = api("UpdateResourceW", w.BOOL, w.HANDLE, c.c_void_p, c.c_void_p, w.WORD, c.c_char_p, w.DWORD)
end = api("EndUpdateResourceW", w.BOOL, w.HANDLE, w.BOOL)
load = api("LoadLibraryExW", w.HMODULE, w.LPCWSTR, w.HANDLE, w.DWORD)
free = api("FreeLibrary", w.BOOL, w.HMODULE)
NAMES = c.WINFUNCTYPE(w.BOOL, w.HMODULE, c.c_void_p, c.c_void_p, c.c_void_p)
LANGS = c.WINFUNCTYPE(w.BOOL, w.HMODULE, c.c_void_p, c.c_void_p, w.WORD, c.c_void_p)
names = api("EnumResourceNamesW", w.BOOL, w.HMODULE, c.c_void_p, NAMES, c.c_void_p)
langs = api("EnumResourceLanguagesW", w.BOOL, w.HMODULE, c.c_void_p, c.c_void_p, LANGS, c.c_void_p)


def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())
    return ok


def existing(exe, kind):
    """The (id or name, language) of each resource of a kind."""
    found = []
    module = check(load(str(exe), None, 2))  # as data, never run

    def each(_module, _kind, name, _param):
        key = name if (name or 0) < 0x10000 else c.wstring_at(name)

        def lang(_module, _kind, _name, language, _param):
            found.append((key, language))
            return True

        langs(module, kind, name, LANGS(lang), None)
        return True

    names(module, kind, NAMES(each), None)
    free(module)
    return found


def block(key, value=b"", children=b"", text=False):
    """One entry of a version resource: lengths, name, value and children, each on 4 bytes."""
    pad = lambda data: data + b"\0" * (-len(data) % 4)
    head = pad(b"\0" * 6 + (key + "\0").encode("utf-16le"))
    body = pad(head + value) + children if children else head + value
    size = len(value) // 2 if text else len(value)
    return struct.pack("<HHH", len(body), size, int(text)) + body[6:]


def version_info(version):
    major, minor, patch = (int(n) for n in version.split("-")[0].split("."))
    high, low = major << 16 | minor, patch << 16
    fixed = struct.pack("<13I", 0xFEEF04BD, 0x10000, high, low, high, low, 0x3F, 0, 0x40004, 1, 0, 0, 0)
    texts = {
        "FileDescription": "AuraForge",
        "FileVersion": version,
        "InternalName": "AuraForge",
        "LegalCopyright": "GPL-3.0. Based on Vortex by Black Tree Gaming Ltd.",
        "OriginalFilename": "AuraForge.exe",
        "ProductName": "AuraForge",
        "ProductVersion": version,
    }
    strings = b""
    for name, value in texts.items():
        entry = block(name, (value + "\0").encode("utf-16le"), text=True)
        strings += entry + b"\0" * (-len(entry) % 4)
    table = block("StringFileInfo", children=block("040904b0", children=strings, text=True), text=True)
    table += b"\0" * (-len(table) % 4)
    codes = block("VarFileInfo", children=block("Translation", struct.pack("<HH", 0x409, 1200)), text=True)
    return block("VS_VERSION_INFO", fixed, table + codes)


def brand(exe, icon, version):
    ico = icon.read_bytes()
    count = struct.unpack_from("<HHH", ico)[2]
    old = {kind: existing(exe, kind) for kind in (RT_ICON, RT_GROUP_ICON, RT_VERSION)}
    # Windows shows the first icon group, so ours replaces the first one there
    group = old[RT_GROUP_ICON][0][0] if old[RT_GROUP_ICON] else 1
    handle = check(begin(str(exe), False))
    try:

        def put(kind, name, language, data):
            pointer = c.cast(c.c_wchar_p(name), c.c_void_p) if isinstance(name, str) else name
            check(update(handle, kind, pointer, language, data, len(data) if data else 0))

        for kind, entries in old.items():
            for name, language in entries:
                put(kind, name, language, None)
        directory = struct.pack("<HHH", 0, 1, count)
        for index in range(count):
            entry = struct.unpack_from("<BBBBHHII", ico, 6 + 16 * index)
            put(RT_ICON, index + 1, ENGLISH, ico[entry[7] : entry[7] + entry[6]])
            directory += struct.pack("<BBBBHHIH", *entry[:7], index + 1)
        put(RT_GROUP_ICON, group, ENGLISH, directory)
        put(RT_VERSION, 1, ENGLISH, version_info(version))
    except BaseException:
        end(handle, True)
        raise
    check(end(handle, False))

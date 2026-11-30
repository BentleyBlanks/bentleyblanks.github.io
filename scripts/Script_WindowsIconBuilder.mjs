// Windows 应用图标（PNG -> 多分辨率 .ico）与可执行文件 PE 资源修补器（图标 + 版本元数据）。
//
// 零第三方依赖：
//   - BuildIcoFromPngs：纯 Node 校验 PNG 头部并封装标准 Vista+ PNG-in-ICO；
//   - BuildVersionInfoResource：按 Win32 VS_VERSIONINFO 二进制结构编码文件描述、产品名、版本号等；
//   - PatchWindowsExecutableResources：在 Windows 上通过 kernel32.dll UpdateResourceW 直接写入
//     RT_GROUP_ICON / RT_ICON / RT_VERSION，让生成的 <Game>.exe 拥有专属游戏图标与文件属性。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const ExecFile = promisify(execFile);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 读取 PNG 的宽高（零依赖直接读 IHDR 块）。 */
export function ReadPngDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("不是合法的 PNG 图片数据");
  }
  if (buffer.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("PNG 缺少 IHDR 头");
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) throw new Error("PNG 尺寸无效");
  return { width, height };
}

/**
 * 将一组 PNG Buffer 打包为标准 Windows .ico（PNG-in-ICO，支持 16~256 px）。
 * 返回 { icoBuffer, entries: [{ width, height, bytes }] }。
 */
export function BuildIcoFromPngs(pngBuffers) {
  if (!Array.isArray(pngBuffers) || pngBuffers.length === 0) {
    throw new Error("至少需要一张 PNG 图片来生成 .ico");
  }
  const bySize = new Map();
  for (const raw of pngBuffers) {
    const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    const { width, height } = ReadPngDimensions(buffer);
    if (width > 256 || height > 256) {
      throw new Error(`ICO 帧尺寸超出 256px 上限：${width}x${height}`);
    }
    bySize.set(`${width}x${height}`, { width, height, buffer });
  }
  const frames = [...bySize.values()].sort((a, b) => (b.width * b.height) - (a.width * a.height));
  const headerSize = 6 + frames.length * 16;
  const totalBytes = headerSize + frames.reduce((sum, item) => sum + item.buffer.length, 0);
  const out = Buffer.alloc(totalBytes);
  out.writeUInt16LE(0, 0);             // idReserved
  out.writeUInt16LE(1, 2);             // idType = 1 (ICO)
  out.writeUInt16LE(frames.length, 4); // idCount

  let offset = headerSize;
  const entries = [];
  frames.forEach((frame, index) => {
    const pos = 6 + index * 16;
    out.writeUInt8(frame.width >= 256 ? 0 : frame.width, pos);
    out.writeUInt8(frame.height >= 256 ? 0 : frame.height, pos + 1);
    out.writeUInt8(0, pos + 2);        // bColorCount
    out.writeUInt8(0, pos + 3);        // bReserved
    out.writeUInt16LE(1, pos + 4);     // wPlanes
    out.writeUInt16LE(32, pos + 6);    // wBitCount
    out.writeUInt32LE(frame.buffer.length, pos + 8);
    out.writeUInt32LE(offset, pos + 12);
    frame.buffer.copy(out, offset);
    offset += frame.buffer.length;
    entries.push({ width: frame.width, height: frame.height, bytes: frame.buffer.length });
  });
  return { icoBuffer: out, entries, frames };
}

/**
 * 从项目图标源 PNG 列表生成多分辨率（256/64/48/32/16）的 .ico 与主 .png。
 * 若环境有 sharp，则自动缩放补齐 256/64/48/32/16 全套清晰尺寸；否则直接打包已有 <=256px PNG。
 */
export async function PrepareGameIconFiles(iconPaths, { sharpModule = null } = {}) {
  const existing = (iconPaths || []).filter((file) => file && fs.existsSync(file));
  if (!existing.length) return null;

  const sources = [];
  for (const file of existing) {
    const buffer = fs.readFileSync(file);
    const dims = ReadPngDimensions(buffer);
    sources.push({ file, buffer, ...dims });
  }
  sources.sort((a, b) => (b.width * b.height) - (a.width * a.height));
  const largest = sources[0];

  const pngBySize = new Map();
  for (const src of sources) {
    if (src.width === src.height && src.width <= 256) {
      pngBySize.set(src.width, src.buffer);
    }
  }

  const targetSizes = [256, 64, 48, 32, 16];
  if (sharpModule) {
    for (const size of targetSizes) {
      if (pngBySize.has(size)) continue;
      const resized = await sharpModule(largest.buffer)
        .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
      pngBySize.set(size, resized);
    }
  } else if (pngBySize.size === 0) {
    // 无 sharp 且所有源图均 >256px 时跳过 .ico 生成，仍保留主 PNG 给窗口运行时图标使用。
    return { icoBuffer: null, pngBuffer: largest.buffer, entries: [], frames: [] };
  }

  const built = BuildIcoFromPngs([...pngBySize.values()]);
  const pngBuffer = pngBySize.get(256) || largest.buffer;
  return { ...built, pngBuffer };
}

/** 将 .ico 解析为 Win32 PE 所需的 RT_GROUP_ICON 字节与 RT_ICON 帧数组。 */
export function BuildPeGroupIconResources(icoBuffer, startIconId = 1) {
  if (!Buffer.isBuffer(icoBuffer) || icoBuffer.length < 6) {
    throw new Error("ICO 数据无效");
  }
  const type = icoBuffer.readUInt16LE(2);
  const count = icoBuffer.readUInt16LE(4);
  if (type !== 1 || count < 1) throw new Error("ICO 头类型或帧数无效");

  const group = Buffer.alloc(6 + count * 14);
  group.writeUInt16LE(0, 0);
  group.writeUInt16LE(1, 2);
  group.writeUInt16LE(count, 4);

  const icons = [];
  for (let i = 0; i < count; i += 1) {
    const srcPos = 6 + i * 16;
    const dstPos = 6 + i * 14;
    const bytesInRes = icoBuffer.readUInt32LE(srcPos + 8);
    const imageOffset = icoBuffer.readUInt32LE(srcPos + 12);
    const id = startIconId + i;
    icoBuffer.copy(group, dstPos, srcPos, srcPos + 12);
    group.writeUInt16LE(id, dstPos + 12);
    icons.push({ id, data: Buffer.from(icoBuffer.subarray(imageOffset, imageOffset + bytesInRes)) });
  }
  return { groupData: group, icons };
}

function ParseNumericVersion(versionText) {
  const clean = String(versionText || "0.1.0").split("-")[0];
  const nums = clean.split(".").map((part) => Math.max(0, Math.min(65535, Number.parseInt(part, 10) || 0)));
  while (nums.length < 4) nums.push(0);
  return nums.slice(0, 4);
}

function Pad4(length) {
  const rem = length % 4;
  return rem === 0 ? 0 : 4 - rem;
}

function EncodeUtf16Z(text) {
  return Buffer.from(`${String(text ?? "")}\0`, "utf16le");
}

function BuildVersionNode(key, valueBuffer, type, children = [], { valueLengthWords = false } = {}) {
  const keyBuf = EncodeUtf16Z(key);
  const headerLen = 6 + keyBuf.length;
  const padAfterKey = Pad4(headerLen);
  const valLen = valueBuffer ? valueBuffer.length : 0;
  const wValueLength = valueLengthWords ? Math.floor(valLen / 2) : valLen;

  const parts = [Buffer.alloc(6), keyBuf];
  if (padAfterKey) parts.push(Buffer.alloc(padAfterKey));
  let cursor = headerLen + padAfterKey;

  if (valLen > 0) {
    parts.push(valueBuffer);
    cursor += valLen;
  }

  for (let i = 0; i < children.length; i += 1) {
    const padBeforeChild = Pad4(cursor);
    if (padBeforeChild) {
      parts.push(Buffer.alloc(padBeforeChild));
      cursor += padBeforeChild;
    }
    parts.push(children[i]);
    cursor += children[i].length;
  }

  const out = Buffer.concat(parts);
  out.writeUInt16LE(out.length, 0);
  out.writeUInt16LE(wValueLength, 2);
  out.writeUInt16LE(type, 4);
  return out;
}

/**
 * 构造标准 Win32 VS_VERSIONINFO 二进制资源（RT_VERSION = 16, ID = 1）。
 */
export function BuildVersionInfoResource(meta = {}) {
  const [f0, f1, f2, f3] = ParseNumericVersion(meta.fileVersion || meta.version || "0.1.0");
  const [p0, p1, p2, p3] = ParseNumericVersion(meta.productVersion || meta.version || "0.1.0");

  const fixed = Buffer.alloc(52);
  fixed.writeUInt32LE(0xfeef04bd, 0);  // dwSignature
  fixed.writeUInt32LE(0x00010000, 4);  // dwStrucVersion
  fixed.writeUInt32LE(((f0 << 16) | f1) >>> 0, 8);
  fixed.writeUInt32LE(((f2 << 16) | f3) >>> 0, 12);
  fixed.writeUInt32LE(((p0 << 16) | p1) >>> 0, 16);
  fixed.writeUInt32LE(((p2 << 16) | p3) >>> 0, 20);
  fixed.writeUInt32LE(0x0000003f, 24); // dwFileFlagsMask
  fixed.writeUInt32LE(0, 28);          // dwFileFlags
  fixed.writeUInt32LE(0x00040004, 32); // VOS_NT_WINDOWS32
  fixed.writeUInt32LE(0x00000001, 36); // VFT_APP
  fixed.writeUInt32LE(0, 40);          // dwFileSubtype
  fixed.writeUInt32LE(0, 44);          // dwFileDateMS
  fixed.writeUInt32LE(0, 48);          // dwFileDateLS

  const versionText = `${f0}.${f1}.${f2}.${f3}`;
  const strings = {
    CompanyName: meta.companyName || "BentleyBlanks",
    FileDescription: meta.fileDescription || meta.productName || "Windows Game",
    FileVersion: meta.fileVersion || versionText,
    InternalName: meta.internalName || meta.productName || "Game",
    LegalCopyright: meta.legalCopyright || "Copyright © BentleyBlanks",
    OriginalFilename: meta.originalFilename || "Game.exe",
    ProductName: meta.productName || "Windows Game",
    ProductVersion: meta.productVersion || meta.version || versionText,
  };

  const stringNodes = Object.entries(strings).map(([k, v]) =>
    BuildVersionNode(k, EncodeUtf16Z(v), 1, [], { valueLengthWords: true })
  );
  // 040904B0 = US English + Unicode BMP（Windows 资源管理器通读，完整支持中文 UTF-16 字符串）
  const stringTable = BuildVersionNode("040904B0", null, 1, stringNodes);
  const stringFileInfo = BuildVersionNode("StringFileInfo", null, 1, [stringTable]);

  const transVal = Buffer.alloc(4);
  transVal.writeUInt16LE(0x0409, 0);
  transVal.writeUInt16LE(0x04b0, 2);
  const translation = BuildVersionNode("Translation", transVal, 0);
  const varFileInfo = BuildVersionNode("VarFileInfo", null, 1, [translation]);

  return BuildVersionNode("VS_VERSION_INFO", fixed, 0, [stringFileInfo, varFileInfo]);
}

const WIN32_PATCH_PS = String.raw`
param(
  [Parameter(Mandatory=$true)][string]$ExePath,
  [Parameter(Mandatory=$true)][string]$SpecPath
)
$ErrorActionPreference = 'Stop'
$spec = Get-Content -LiteralPath $SpecPath -Raw -Encoding UTF8 | ConvertFrom-Json

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class WinPackPePatcher {
  private const uint LOAD_LIBRARY_AS_DATAFILE = 0x00000002;
  private const uint LOAD_LIBRARY_AS_IMAGE_RESOURCE = 0x00000020;

  private delegate bool EnumResNameProc(IntPtr hModule, IntPtr lpszType, IntPtr lpszName, IntPtr lParam);
  private delegate bool EnumResLangProc(IntPtr hModule, IntPtr lpszType, IntPtr lpszName, ushort wIDLanguage, IntPtr lParam);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern IntPtr LoadLibraryExW(string lpFileName, IntPtr hFile, uint dwFlags);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool FreeLibrary(IntPtr hModule);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool EnumResourceNamesW(IntPtr hModule, IntPtr lpszType, EnumResNameProc lpEnumFunc, IntPtr lParam);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool EnumResourceLanguagesW(IntPtr hModule, IntPtr lpszType, IntPtr lpszName, EnumResLangProc lpEnumFunc, IntPtr lParam);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern IntPtr BeginUpdateResourceW(string pFileName, bool bDeleteExistingResources);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool UpdateResourceW(IntPtr hUpdate, IntPtr lpType, IntPtr lpName, ushort wLanguage, byte[] lpData, uint cbData);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool EndUpdateResourceW(IntPtr hUpdate, bool fDiscard);

  private static bool IsIntResource(IntPtr p) {
    ulong v = (ulong)p.ToInt64();
    return (v >> 16) == 0;
  }

  public class ResEntry {
    public bool IsInt;
    public int IntId;
    public string StrName;
    public ushort Lang;
  }

  private static List<ResEntry> ListResources(string exePath, int resType) {
    var list = new List<ResEntry>();
    IntPtr mod = LoadLibraryExW(exePath, IntPtr.Zero, LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE);
    if (mod == IntPtr.Zero) return list;
    try {
      EnumResourceNamesW(mod, (IntPtr)resType, (h, t, name, l) => {
        bool isInt = IsIntResource(name);
        int intId = isInt ? (int)name.ToInt64() : 0;
        string strName = isInt ? null : Marshal.PtrToStringUni(name);
        bool foundLang = false;
        EnumResourceLanguagesW(h, t, name, (h2, t2, n2, lang, l2) => {
          foundLang = true;
          list.Add(new ResEntry { IsInt = isInt, IntId = intId, StrName = strName, Lang = lang });
          return true;
        }, IntPtr.Zero);
        if (!foundLang) {
          list.Add(new ResEntry { IsInt = isInt, IntId = intId, StrName = strName, Lang = 1033 });
        }
        return true;
      }, IntPtr.Zero);
    } finally {
      FreeLibrary(mod);
    }
    return list;
  }

  private static void UpdateOne(IntPtr hUpdate, int resType, ResEntry entry, byte[] data) {
    IntPtr namePtr = entry.IsInt ? (IntPtr)entry.IntId : Marshal.StringToHGlobalUni(entry.StrName);
    try {
      bool ok = UpdateResourceW(hUpdate, (IntPtr)resType, namePtr, entry.Lang, data, data == null ? 0u : (uint)data.Length);
      if (!ok) {
        int err = Marshal.GetLastWin32Error();
        throw new Exception("UpdateResourceW failed for type " + resType + " err=" + err);
      }
    } finally {
      if (!entry.IsInt) Marshal.FreeHGlobal(namePtr);
    }
  }

  public static string Patch(string exePath, byte[] groupIcon, byte[][] iconFrames, byte[] versionInfo) {
    var existingGroups = ListResources(exePath, 14);
    var existingIcons = ListResources(exePath, 3);
    var existingVersions = ListResources(exePath, 16);

    ResEntry targetGroup = existingGroups.Count > 0
      ? existingGroups[0]
      : new ResEntry { IsInt = true, IntId = 1, Lang = 1033 };
    ushort iconLang = targetGroup.Lang;

    IntPtr hUpdate = BeginUpdateResourceW(exePath, false);
    if (hUpdate == IntPtr.Zero) {
      throw new Exception("BeginUpdateResourceW failed err=" + Marshal.GetLastWin32Error());
    }
    bool committed = false;
    try {
      if (groupIcon != null && iconFrames != null && iconFrames.Length > 0) {
        foreach (var oldIcon in existingIcons) {
          UpdateOne(hUpdate, 3, oldIcon, null);
        }
        foreach (var oldGroup in existingGroups) {
          UpdateOne(hUpdate, 14, oldGroup, null);
        }
        for (int i = 0; i < iconFrames.Length; i++) {
          UpdateOne(hUpdate, 3, new ResEntry { IsInt = true, IntId = i + 1, Lang = iconLang }, iconFrames[i]);
        }
        UpdateOne(hUpdate, 14, targetGroup, groupIcon);
      }
      if (versionInfo != null && versionInfo.Length > 0) {
        ushort verLang = existingVersions.Count > 0 ? existingVersions[0].Lang : (ushort)1033;
        foreach (var oldVer in existingVersions) {
          UpdateOne(hUpdate, 16, oldVer, null);
        }
        UpdateOne(hUpdate, 16, new ResEntry { IsInt = true, IntId = 1, Lang = verLang }, versionInfo);
      }
      if (!EndUpdateResourceW(hUpdate, false)) {
        throw new Exception("EndUpdateResourceW failed err=" + Marshal.GetLastWin32Error());
      }
      committed = true;
    } finally {
      if (!committed) EndUpdateResourceW(hUpdate, true);
    }
    return targetGroup.IsInt ? ("#" + targetGroup.IntId) : targetGroup.StrName;
  }
}
"@

$groupBytes = $null
$iconList = New-Object 'System.Collections.Generic.List[byte[]]'
if ($spec.groupIconPath -and (Test-Path -LiteralPath $spec.groupIconPath)) {
  $groupBytes = [System.IO.File]::ReadAllBytes($spec.groupIconPath)
  foreach ($framePath in $spec.iconFramePaths) {
    $iconList.Add([System.IO.File]::ReadAllBytes($framePath))
  }
}
$verBytes = $null
if ($spec.versionInfoPath -and (Test-Path -LiteralPath $spec.versionInfoPath)) {
  $verBytes = [System.IO.File]::ReadAllBytes($spec.versionInfoPath)
}
$groupId = [WinPackPePatcher]::Patch($ExePath, $groupBytes, $iconList.ToArray(), $verBytes)
Write-Output ("PATCHED_GROUP=" + $groupId)
`;

/**
 * 修补 Windows .exe 的应用图标与文件版本信息。
 * 非 Windows 平台平滑跳过并返回 { patched: false, reason }。
 */
export async function PatchWindowsExecutableResources(exePath, { icoBuffer = null, versionInfo = null } = {}) {
  if (process.platform !== "win32") {
    return { patched: false, reason: `当前平台 ${process.platform} 跳过 Win32 PE 资源修补` };
  }
  if (!icoBuffer && !versionInfo) {
    return { patched: false, reason: "无图标或版本信息需要修补" };
  }
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "WinPackPePatch-"));
  try {
    const spec = { groupIconPath: null, iconFramePaths: [], versionInfoPath: null };
    let iconCount = 0;
    if (icoBuffer) {
      const { groupData, icons } = BuildPeGroupIconResources(icoBuffer, 1);
      spec.groupIconPath = path.join(workDir, "group.bin");
      fs.writeFileSync(spec.groupIconPath, groupData);
      for (const frame of icons) {
        const framePath = path.join(workDir, `icon_${frame.id}.bin`);
        fs.writeFileSync(framePath, frame.data);
        spec.iconFramePaths.push(framePath);
      }
      iconCount = icons.length;
    }
    if (versionInfo) {
      const verBuf = Buffer.isBuffer(versionInfo) ? versionInfo : BuildVersionInfoResource(versionInfo);
      spec.versionInfoPath = path.join(workDir, "version.bin");
      fs.writeFileSync(spec.versionInfoPath, verBuf);
    }
    const specPath = path.join(workDir, "spec.json");
    const psPath = path.join(workDir, "patch.ps1");
    fs.writeFileSync(specPath, JSON.stringify(spec), "utf8");
    fs.writeFileSync(psPath, WIN32_PATCH_PS, "utf8");

    const { stdout } = await ExecFile(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath, "-ExePath", path.resolve(exePath), "-SpecPath", specPath],
      { encoding: "utf8", windowsHide: true, timeout: 60000 }
    );
    const match = /^PATCHED_GROUP=(.*)$/m.exec(stdout || "");
    return {
      patched: true,
      iconGroupId: match ? match[1].trim() : null,
      iconCount,
      versionPatched: Boolean(versionInfo),
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

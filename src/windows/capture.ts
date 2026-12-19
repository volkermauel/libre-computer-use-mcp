import { ComputerUseError } from "../core/types.ts";
import {
  parseBridgeResponse,
  runEncodedPowerShell,
  type JsonValue,
} from "./uia-bridge.ts";

export interface CaptureResult {
  pngBase64: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  originX: number;
  originY: number;
  zIndex: number;
}

export interface ScreenshotMappingRect {
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  originX: number;
  originY: number;
}

/** Maps screenshot pixel coordinates back to screen coordinates using original window size. */
export function mapScreenshotPoint(
  rect: ScreenshotMappingRect,
  x: number,
  y: number,
): { x: number; y: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new ComputerUseError("invalid_params", "coordinates must be finite numbers");
  }
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    throw new ComputerUseError(
      "bounds_changed",
      `point (${x}, ${y}) is outside the observed screenshot bounds ${rect.width}x${rect.height}`,
    );
  }
  if (rect.width <= 0 || rect.height <= 0 || rect.sourceWidth <= 0 || rect.sourceHeight <= 0) {
    throw new ComputerUseError("bounds_changed", "observed screenshot has invalid dimensions");
  }
  return {
    x: Math.round(rect.originX + (x * rect.sourceWidth) / rect.width),
    y: Math.round(rect.originY + (y * rect.sourceHeight) / rect.height),
  };
}

export interface CaptureOptions {
  maxEdge?: number;
  timeoutMs?: number;
}

export interface CaptureDimensions {
  width: number;
  height: number;
  scale: number;
}

export interface RectLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

function positiveDimension(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(1, Math.round(value));
}

/** Scales width/height down to fit maxEdge without upscaling; scale is 1 when already small enough. */
export function scaleToMaxEdge(width: number, height: number, maxEdge?: number): CaptureDimensions {
  const w = positiveDimension(width);
  const h = positiveDimension(height);
  const limit = maxEdge === undefined || !Number.isFinite(maxEdge) ? 0 : Math.floor(maxEdge);
  const longest = Math.max(w, h);
  if (limit <= 0 || longest <= limit) return { width: w, height: h, scale: 1 };
  const scale = limit / longest;
  return {
    width: Math.max(1, Math.floor(w * scale + 0.5)),
    height: Math.max(1, Math.floor(h * scale + 0.5)),
    scale,
  };
}

export function fitWithinMaxEdge(
  width: number,
  height: number,
  maxEdge?: number,
): { width: number; height: number } {
  const dims = scaleToMaxEdge(width, height, maxEdge);
  return { width: dims.width, height: dims.height };
}

/** Intersects a crop rectangle with image bounds; returns null when there is no overlap. */
export function clampCropRect(bounds: { width: number; height: number }, crop: RectLike): RectLike | null {
  const boundW = positiveDimension(bounds.width);
  const boundH = positiveDimension(bounds.height);
  const left = Math.max(0, Math.round(crop.x));
  const top = Math.max(0, Math.round(crop.y));
  const right = Math.min(boundW, Math.round(crop.x + crop.width));
  const bottom = Math.min(boundH, Math.round(crop.y + crop.height));
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  return { x: left, y: top, width, height };
}

function isRecord(value: JsonValue): value is { [key: string]: JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCaptureResult(value: JsonValue): CaptureResult {
  if (!isRecord(value)) {
    throw new ComputerUseError("internal", "invalid capture result");
  }
  const pngBase64 = value.pngBase64;
  const width = value.width;
  const height = value.height;
  const sourceWidth = value.sourceWidth ?? width;
  const sourceHeight = value.sourceHeight ?? height;
  const originX = value.originX;
  const originY = value.originY;
  const zIndex = value.zIndex;
  if (typeof pngBase64 !== "string" || pngBase64.length === 0) {
    throw new ComputerUseError("internal", "capture result is missing pngBase64");
  }
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    typeof sourceWidth !== "number" ||
    typeof sourceHeight !== "number" ||
    typeof originX !== "number" ||
    typeof originY !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    !Number.isFinite(originX) ||
    !Number.isFinite(originY) ||
    width <= 0 ||
    height <= 0 ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new ComputerUseError("internal", "capture result has invalid dimensions or origin");
  }
  return {
    pngBase64,
    width,
    height,
    sourceWidth,
    sourceHeight,
    originX,
    originY,
    zIndex: typeof zIndex === "number" && Number.isFinite(zIndex) ? Math.round(zIndex) : 0,
  };
}

/** Captures a window using PrintWindow(PW_RENDERFULLCONTENT) with a CopyFromScreen fallback. */
export const CAPTURE_SCRIPT = String.raw`$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  Add-Type -AssemblyName System.Drawing
  $captureSource = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class CuaCapture {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("user32.dll")]
  static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

  [DllImport("user32.dll")]
  static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);

  [DllImport("user32.dll")]
  static extern bool IsWindow(IntPtr hWnd);

  public static string CaptureWindow(long hwndValue, int maxEdge) {
    IntPtr hwnd = new IntPtr(hwndValue);
    if (!IsWindow(hwnd)) {
      throw new Exception("window " + hwndValue + " was not found");
    }
    RECT rect;
    if (!GetWindowRect(hwnd, out rect)) {
      throw new Exception("GetWindowRect failed");
    }
    int width = rect.Right - rect.Left;
    int height = rect.Bottom - rect.Top;
    if (width <= 0 || height <= 0) {
      throw new Exception("window has empty bounds");
    }
    int originX = rect.Left;
    int originY = rect.Top;
    using (Bitmap bitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
      bool captured = false;
      using (Graphics g = Graphics.FromImage(bitmap)) {
        IntPtr hdc = g.GetHdc();
        try {
          // Flag 2 is PW_RENDERFULLCONTENT (DWM rendered content).
          captured = PrintWindow(hwnd, hdc, 2);
        } finally {
          g.ReleaseHdc(hdc);
        }
        if (!captured) {
          try {
            g.CopyFromScreen(originX, originY, 0, 0, new Size(width, height), CopyPixelOperation.SourceCopy);
            captured = true;
          } catch {
            captured = false;
          }
        }
      }
      if (!captured) {
        throw new Exception("PrintWindow and screen capture both failed");
      }
      Bitmap output = bitmap;
      int outWidth = width;
      int outHeight = height;
      if (maxEdge > 0 && (width > maxEdge || height > maxEdge)) {
        double scale = Math.Min((double)maxEdge / width, (double)maxEdge / height);
        outWidth = Math.Max(1, (int)Math.Floor(width * scale + 0.5));
        outHeight = Math.Max(1, (int)Math.Floor(height * scale + 0.5));
        output = new Bitmap(outWidth, outHeight, PixelFormat.Format32bppArgb);
        using (Graphics resized = Graphics.FromImage(output)) {
          resized.InterpolationMode = InterpolationMode.HighQualityBicubic;
          resized.DrawImage(bitmap, 0, 0, outWidth, outHeight);
        }
      }
      try {
        using (MemoryStream stream = new MemoryStream()) {
          output.Save(stream, ImageFormat.Png);
          string base64 = Convert.ToBase64String(stream.ToArray());
          return "{\"pngBase64\":\"" + base64 + "\",\"width\":" + outWidth + ",\"height\":" + outHeight + ",\"sourceWidth\":" + width + ",\"sourceHeight\":" + height + ",\"originX\":" + originX + ",\"originY\":" + originY + ",\"zIndex\":0}";
        }
      } finally {
        if (!object.ReferenceEquals(output, bitmap)) {
          output.Dispose();
        }
      }
    }
  }
}
'@
  Add-Type -TypeDefinition $captureSource -ReferencedAssemblies System.Drawing
  $raw = [Console]::In.ReadToEnd()
  if ([string]::IsNullOrWhiteSpace($raw)) { throw "empty capture request" }
  $req = $raw | ConvertFrom-Json
  $hwnd = [long]$req.windowId
  $maxEdge = 0
  if ($null -ne $req.maxEdge) { $maxEdge = [int]$req.maxEdge }
  $innerJson = [CuaCapture]::CaptureWindow($hwnd, $maxEdge)
  $inner = $innerJson | ConvertFrom-Json
  $response = @{ ok = $true; result = $inner }
  [Console]::Out.WriteLine(($response | ConvertTo-Json -Depth 10 -Compress))
} catch {
  $message = [string]$_.Exception.Message
  $response = @{ ok = $false; error = @{ code = "internal"; message = $message } }
  [Console]::Out.WriteLine(($response | ConvertTo-Json -Depth 10 -Compress))
}`;

export async function captureWindow(windowId: number, options: CaptureOptions = {}): Promise<CaptureResult> {
  if (process.platform !== "win32") {
    throw new ComputerUseError("unsupported", "Windows window capture is only available on Windows");
  }
  if (!Number.isFinite(windowId) || windowId === 0) {
    throw new ComputerUseError("invalid_params", "windowId must be a non-zero window handle");
  }
  const request = JSON.stringify({ windowId, maxEdge: options.maxEdge ?? 0 });
  const { stdout, stderr, exitCode } = await runEncodedPowerShell(CAPTURE_SCRIPT, request, {
    timeoutMs: options.timeoutMs ?? 15_000,
  });
  let resultValue: JsonValue;
  try {
    resultValue = parseBridgeResponse(stdout);
  } catch (error) {
    if (exitCode !== 0 && !stdout.trim()) {
      const detail = stderr.trim().slice(0, 2000);
      throw new ComputerUseError("internal", `PowerShell capture exited with ${exitCode}: ${detail}`);
    }
    throw error;
  }
  return parseCaptureResult(resultValue);
}

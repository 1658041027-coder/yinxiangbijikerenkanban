import { execFile } from 'child_process';
import fs from 'fs';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const PRESENTATION_PROG_IDS = [
  'PowerPoint.Application',
  'KWPP.Application',
  'Wpp.Application',
  'WPP.Application',
] as const;

export const WORD_PROG_IDS = [
  'Word.Application',
  'KWPS.Application',
  'Wps.Application',
  'WPS.Application',
] as const;

/** 设为 1 时，静默导出失败才尝试弹出 WPS/Office 窗口（默认关闭） */
const ALLOW_VISIBLE_OFFICE_FALLBACK = process.env.WB_OFFICE_COM_VISIBLE === '1';

function escapePs(value: string) {
  return value.replace(/'/g, "''");
}

async function runPowerShell(script: string, timeoutMs = 180_000) {
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeout: timeoutMs, windowsHide: true },
  );
}

function stealthAppLines(kind: 'word' | 'ppt', visible: boolean) {
  const alertVal = kind === 'word' ? '0' : '1'; // wdAlertsNone / ppAlertsNone
  if (visible) {
    return [
      `$app.Visible = $true`,
      `try { $app.DisplayAlerts = ${alertVal} } catch {}`,
    ];
  }
  return [
    'try { $app.Visible = $false } catch {}',
    `try { $app.DisplayAlerts = ${alertVal} } catch {}`,
    'try { $app.WindowState = 2 } catch {}',
    'try { $app.ShowWindowsInTaskbar = $false } catch {}',
  ];
}

function hideOfficeWindowsLines(kind: 'word' | 'ppt') {
  if (kind === 'word') {
    return [
      'try { foreach ($w in @($app.Windows)) { $w.Visible = $false } } catch {}',
      'try { $app.ActiveWindow.Visible = $false } catch {}',
    ];
  }
  return [
    'try { foreach ($w in @($app.Windows)) { $w.WindowState = 2 } } catch {}',
    'try { $app.ActiveWindow.WindowState = 2 } catch {}',
  ];
}

function quitAppLines() {
  return [
    '$app.Quit()',
    '[System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) | Out-Null',
  ];
}

async function runWithProgIds(
  progIds: readonly string[],
  buildScript: (progId: string, visible: boolean) => string,
  outPath: string,
): Promise<boolean> {
  const modes = ALLOW_VISIBLE_OFFICE_FALLBACK ? [false, true] : [false];
  for (const visible of modes) {
    for (const progId of progIds) {
      try {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {
        /* ignore */
      }
      try {
        await runPowerShell(buildScript(progId, visible));
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) return true;
      } catch {
        /* try next */
      }
    }
  }
  return false;
}

/** ppSaveAsOpenXMLPresentation = 24 */
export async function savePresentationAsPptx(inputPath: string, outPath: string) {
  const escapedIn = escapePs(inputPath);
  const escapedOut = escapePs(outPath);
  return runWithProgIds(
    PRESENTATION_PROG_IDS,
    (progId, visible) => [
      '$ErrorActionPreference = "Stop"',
      `$app = New-Object -ComObject ${progId}`,
      ...stealthAppLines('ppt', visible),
      `$pres = $app.Presentations.Open('${escapedIn}', $true, $true, $false)`,
      ...hideOfficeWindowsLines('ppt'),
      'try { $pres.SaveAs([ref]' + `'${escapedOut}'` + ', [ref]24) } catch { $pres.SaveAs(' + `'${escapedOut}'` + ', 24) }',
      '$pres.Close()',
      ...quitAppLines(),
    ].join('; '),
    outPath,
  );
}

/** ppSaveAsPDF = 32, ppFixedFormatTypePDF = 2 */
export async function savePresentationAsPdf(inputPath: string, outPath: string) {
  const escapedIn = escapePs(inputPath);
  const escapedOut = escapePs(outPath);
  return runWithProgIds(
    PRESENTATION_PROG_IDS,
    (progId, visible) => [
      '$ErrorActionPreference = "Stop"',
      `$app = New-Object -ComObject ${progId}`,
      ...stealthAppLines('ppt', visible),
      `$pres = $app.Presentations.Open('${escapedIn}', $true, $true, $false)`,
      ...hideOfficeWindowsLines('ppt'),
      '$saved = $false',
      'try { $pres.SaveAs([ref]' + `'${escapedOut}'` + ', [ref]32); $saved = $true } catch {}',
      'if (-not $saved) { try { $pres.SaveAs(' + `'${escapedOut}'` + ', 32); $saved = $true } catch {} }',
      'if (-not $saved) { try { $pres.ExportAsFixedFormat(' + `'${escapedOut}'` + ', 2); $saved = $true } catch {} }',
      'if (-not $saved) { throw "export-failed" }',
      '$pres.Close()',
      ...quitAppLines(),
    ].join('; '),
    outPath,
  );
}

/** wdFormatXMLDocument = 12 (docx) */
export async function saveDocumentAsDocx(inputPath: string, outPath: string) {
  const escapedIn = escapePs(inputPath);
  const escapedOut = escapePs(outPath);
  return runWithProgIds(
    WORD_PROG_IDS,
    (progId, visible) => [
      '$ErrorActionPreference = "Stop"',
      `$app = New-Object -ComObject ${progId}`,
      ...stealthAppLines('word', visible),
      `$doc = $app.Documents.Open('${escapedIn}', $false, $true, $false, [Type]::Missing, [Type]::Missing, $false, [Type]::Missing, [Type]::Missing, [Type]::Missing, [Type]::Missing, $false)`,
      ...hideOfficeWindowsLines('word'),
      '$saved = $false',
      'try { $doc.SaveAs([ref]' + `'${escapedOut}'` + ', [ref]12); $saved = $true } catch {}',
      'if (-not $saved) { try { $doc.SaveAs(' + `'${escapedOut}'` + ', 12); $saved = $true } catch {} }',
      'if (-not $saved) { throw "export-failed" }',
      '$doc.Close($false)',
      ...quitAppLines(),
    ].join('; '),
    outPath,
  );
}

/** wdFormatPDF = 17 */
export async function saveDocumentAsPdf(inputPath: string, outPath: string) {
  const escapedIn = escapePs(inputPath);
  const escapedOut = escapePs(outPath);
  return runWithProgIds(
    WORD_PROG_IDS,
    (progId, visible) => [
      '$ErrorActionPreference = "Stop"',
      `$app = New-Object -ComObject ${progId}`,
      ...stealthAppLines('word', visible),
      `$doc = $app.Documents.Open('${escapedIn}', $false, $true, $false, [Type]::Missing, [Type]::Missing, $false, [Type]::Missing, [Type]::Missing, [Type]::Missing, [Type]::Missing, $false)`,
      ...hideOfficeWindowsLines('word'),
      '$saved = $false',
      'try { $doc.ExportAsFixedFormat(' + `'${escapedOut}'` + ', 17); $saved = $true } catch {}',
      'if (-not $saved) { try { $doc.SaveAs([ref]' + `'${escapedOut}'` + ', [ref]17); $saved = $true } catch {} }',
      'if (-not $saved) { try { $doc.SaveAs(' + `'${escapedOut}'` + ', 17); $saved = $true } catch {} }',
      'if (-not $saved) { throw "export-failed" }',
      '$doc.Close($false)',
      ...quitAppLines(),
    ].join('; '),
    outPath,
  );
}

// 代码中文讲解 - VS Code 扩展
// 作者：小猫Lolita日记
// 选中一段代码，发给大模型，用中文大白话逐段讲解：干什么、关键在哪、要注意什么。

const vscode = require('vscode');

const SYSTEM_PROMPT = `你是一个帮学编程的中文用户看懂代码的助手。用户会给你一段代码（可能是任何语言）。
请用中文回答，按这个格式：

**这段代码在干什么：** 一句话说清

**逐段解释：**
把代码一段一段拆开讲（关键的代码行可以引用出来单独讲）

**要注意的：** 如果有容易踩的坑或问题就指出来

要求：说人话；专业词第一次出现时解释一句；不要长篇大论；不要输出多余的开场白。`;

function getCfg() {
  const c = vscode.workspace.getConfiguration('codeExplainer');
  return {
    apiKey: (c.get('apiKey') || '').trim(),
    baseUrl: (c.get('baseUrl') || '').trim() || 'https://api.deepseek.com',
    model: (c.get('model') || '').trim() || 'deepseek-chat'
  };
}

async function callLLM(text, cfg) {
  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const body = JSON.stringify({
    model: cfg.model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: text }
    ],
    temperature: 0.2,
    stream: false
  });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
      body,
      signal: ctrl.signal
    });
    const data = await res.text();
    let j = null;
    try { j = JSON.parse(data); } catch (e) {}
    if (!res.ok) {
      const msg = j && j.error ? (j.error.message || JSON.stringify(j.error)) : data.slice(0, 200);
      throw new Error('接口返回 ' + res.status + '：' + msg);
    }
    const out = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!out) throw new Error('接口没有返回内容：' + data.slice(0, 200));
    return out.trim();
  } finally {
    clearTimeout(timer);
  }
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function mdToHtml(md) {
  let h = esc(md);
  h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  h = h.replace(/^#{1,4}\s*(.+)$/gm, '<h3>$1</h3>');
  h = h.replace(/\n/g, '<br>');
  return '<div class="md">' + h + '</div>';
}

function page(bodyHtml, rawText) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 16px 24px; line-height: 1.7; }
  h1 { font-size: 20px; margin: 0 0 10px; }
  h3 { font-size: 16px; margin: 12px 0 4px; }
  .card { border: 1px solid var(--vscode-panel-border, #8884); border-radius: 8px; padding: 10px 14px; margin-bottom: 12px; }
  .label { font-size: 12px; opacity: .65; margin-bottom: 4px; }
  pre { white-space: pre-wrap; word-break: break-all; margin: 0; font-family: var(--vscode-editor-font-family, monospace); }
  .err { color: #f85149; }
  .loading { opacity: .8; }
</style>
</head>
<body>
  <h1>代码中文讲解</h1>
  <div class="card"><div class="label">代码</div><pre>${esc(rawText)}</pre></div>
  <div class="card"><div class="label">讲解</div>${bodyHtml}</div>
</body>
</html>`;
}

let panel = null;

function ensurePanel() {
  if (!panel) {
    panel = vscode.window.createWebviewPanel(
      'codeExplainerPanel', '代码中文讲解', vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    panel.onDidDispose(() => { panel = null; });
  }
  return panel;
}

async function explain() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('先打开一个代码文件，选中要讲解的代码，再运行。');
    return;
  }
  const sel = editor.selection;
  if (!sel || sel.isEmpty) {
    vscode.window.showWarningMessage('先用鼠标选中要讲解的代码，再运行。');
    return;
  }
  const code = editor.document.getText(sel).trim();
  if (!code) {
    vscode.window.showWarningMessage('选中的内容是空的。');
    return;
  }
  if (code.length > 12000) {
    vscode.window.showWarningMessage('选中的代码太长了（' + code.length + ' 字），选短一点再试。');
    return;
  }

  const cfg = getCfg();
  if (!cfg.apiKey) {
    const pick = await vscode.window.showWarningMessage(
      '还没填 API Key。需要先在设置里填 codeExplainer.apiKey。',
      '去填 API Key', '怎么弄 Key'
    );
    if (pick === '去填 API Key') {
      vscode.commands.executeCommand('workbench.action.openSettings', 'codeExplainer.apiKey');
    } else if (pick === '怎么弄 Key') {
      vscode.env.openExternal(vscode.Uri.parse('https://platform.deepseek.com/'));
    }
    return;
  }

  const lang = editor.document.languageId || '';
  const text = '语言：' + lang + '\n```' + lang + '\n' + code + '\n```';

  const p = ensurePanel();
  p.reveal(vscode.ViewColumn.Beside);
  p.webview.html = page('<div class="loading">正在讲解…</div>', code);

  try {
    const out = await callLLM(text, cfg);
    p.webview.html = page(mdToHtml(out), code);
  } catch (e) {
    const msg = e && e.name === 'AbortError' ? '请求超时，检查一下网络' : (e && e.message ? e.message : String(e));
    p.webview.html = page('<div class="err">讲解失败：' + esc(msg) + '</div>', code);
  }
}

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand('codeExplainer.explain', explain));
}

module.exports = { activate, _mdToHtml: mdToHtml };

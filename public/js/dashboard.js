import { api, $, esc, toast, copy, fmtBytes, fmtDate } from '/js/common.js';

let me;
try {
  me = (await api('/api/admin/me')).organization;
} catch {
  location.replace('/');
}
$('#orgName').textContent = me?.name ?? '';

$('#logout').onclick = async () => {
  await api('/api/admin/auth/logout', { method: 'POST' }).catch(() => {});
  location.replace('/');
};

// nav highlight
document.querySelectorAll('nav a').forEach((a) =>
  a.addEventListener('click', () => {
    document.querySelectorAll('nav a').forEach((x) => x.classList.toggle('active', x === a));
  })
);

// ---------------- knowledge base ----------------
let replaceTarget = null;

async function loadDocs() {
  const { documents, limits } = await api('/api/admin/documents');
  $('#usedText').textContent = `${limits.used} of ${limits.maxDocuments} documents`;
  $('#usedBar').style.width = `${(limits.used / limits.maxDocuments) * 100}%`;
  $('#limitsText').textContent = `Up to ${limits.maxDocuments} PDFs · ${limits.maxPagesPerPdf} pages and ${fmtBytes(limits.maxBytesPerPdf)} each`;
  const tbody = $('#docs');
  if (!documents.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted">No documents yet. Upload PDFs to build your knowledge base.</td></tr>';
    return;
  }
  tbody.innerHTML = documents
    .map(
      (d) => `<tr>
        <td><strong>${esc(d.filename)}</strong> ${d.status === 'ready' ? '<span class="badge ok">indexed</span>' : `<span class="badge bad">${esc(d.status)}</span>`}</td>
        <td class="num">${d.pageCount}</td>
        <td class="num">${fmtBytes(d.sizeBytes)}</td>
        <td class="num">${d.chunkCount}</td>
        <td class="small muted">${fmtDate(d.createdAt)}</td>
        <td class="num"><button class="btn small" data-replace="${d.id}">Replace</button> <button class="btn small danger" data-del="${d.id}" data-name="${esc(d.filename)}">Delete</button></td>
      </tr>`
    )
    .join('');
}

async function uploadFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const msg = $('#uploadMsg');
  msg.innerHTML = `<div class="alert warn">Uploading and indexing ${files.length} file(s)…</div>`;
  const form = new FormData();
  files.forEach((f) => form.append('files', f));
  try {
    const { results } = await api('/api/admin/documents', { method: 'POST', form });
    const ok = results.filter((r) => r.ok);
    const bad = results.filter((r) => !r.ok);
    msg.innerHTML =
      (ok.length ? `<div class="alert ok">Indexed: ${ok.map((r) => `${esc(r.document.filename)} (${r.document.pageCount} pages, ${r.document.chunkCount} chunks)`).join(', ')}</div>` : '') +
      (bad.length ? `<div class="alert error"><ul class="results" style="margin:0;padding-left:1rem">${bad.map((r) => `<li>${esc(r.error.message)}</li>`).join('')}</ul></div>` : '');
  } catch (e) {
    msg.innerHTML = `<div class="alert error">${esc(e.message)}</div>`;
  }
  await loadDocs();
}

const drop = $('#drop');
drop.onclick = () => $('#file').click();
drop.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && $('#file').click();
$('#file').onchange = (e) => {
  uploadFiles(e.target.files);
  e.target.value = '';
};
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => uploadFiles(e.dataTransfer.files));

$('#docs').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  const rep = e.target.closest('[data-replace]');
  if (del) {
    if (!confirm(`Delete "${del.dataset.name}"? The assistant will no longer use it.`)) return;
    try {
      await api(`/api/admin/documents/${del.dataset.del}`, { method: 'DELETE' });
      toast('Document deleted');
    } catch (ex) {
      toast(ex.message);
    }
    loadDocs();
  }
  if (rep) {
    replaceTarget = rep.dataset.replace;
    $('#replaceFile').click();
  }
});
$('#replaceFile').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !replaceTarget) return;
  const form = new FormData();
  form.append('file', f);
  const msg = $('#uploadMsg');
  msg.innerHTML = `<div class="alert warn">Replacing with ${esc(f.name)}…</div>`;
  try {
    const { document: d } = await api(`/api/admin/documents/${replaceTarget}`, { method: 'PUT', form });
    msg.innerHTML = `<div class="alert ok">Replaced with ${esc(d.filename)} (${d.pageCount} pages).</div>`;
  } catch (ex) {
    msg.innerHTML = `<div class="alert error">${esc(ex.message)}</div>`;
  }
  replaceTarget = null;
  loadDocs();
};

// ---------------- assistant ----------------
let embed = {};
function renderAssistant(a) {
  $('#url').value = a.url;
  $('#openUrl').href = a.url;
  $('#rotated').textContent = fmtDate(a.rotatedAt);
  embed = a.embed;
  $('#embedScript').textContent = a.embed.script;
  $('#embedIframe').textContent = a.embed.iframe;
  $('#demoSite').href = `http://localhost:5500/?token=${encodeURIComponent(a.token)}&host=${encodeURIComponent(location.origin)}`;
}
renderAssistant(await api('/api/admin/assistant'));
$('#copyUrl').onclick = () => copy($('#url').value);
document.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(embed[b.dataset.copy])));
$('#regen').onclick = async () => {
  if (!confirm('Regenerate the assistant token? The current link and all existing embeds will stop working immediately.')) return;
  renderAssistant(await api('/api/admin/assistant/regenerate', { method: 'POST' }));
  toast('New token generated, old link revoked');
};

// ---------------- usage ----------------
const OUTCOME = {
  answered: '<span class="badge ok">answered</span>',
  no_answer: '<span class="badge">not in KB</span>',
  needs_review: '<span class="badge warn">needs review</span>',
  error: '<span class="badge bad">error</span>',
};
async function loadUsage() {
  const u = await api('/api/admin/usage');
  $('#sAsked').textContent = u.totals.asked;
  $('#sAnswered').textContent = u.totals.answered;
  $('#sNo').textContent = u.totals.noAnswer;
  $('#sReview').textContent = u.totals.needsReview + u.totals.errors;
  $('#recent').innerHTML = u.recent.length
    ? u.recent
        .map(
          (q) => `<tr><td>${esc(q.question)}</td><td><span class="badge accent">${esc(q.type)}</span></td><td>${OUTCOME[q.outcome] ?? esc(q.outcome)}</td>
          <td class="num small">${(q.latencyMs / 1000).toFixed(1)}s</td><td class="small muted">${fmtDate(q.createdAt)}</td>
          <td class="num"><button class="btn small" data-trace="${q.id}">Trace</button></td></tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="muted">No questions yet. Open your assistant link and ask something.</td></tr>';
}
$('#refreshUsage').onclick = loadUsage;
$('#recent').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-trace]');
  if (!b) return;
  const { trace } = await api(`/api/admin/usage/${b.dataset.trace}/trace`);
  $('#traceBody').textContent = trace.map((s) => `▸ ${s.name}  [${s.kind}${s.model ? ` · ${s.model}` : ''}]  ${s.ms} ms\n${JSON.stringify(s.output ?? s.error ?? {}, null, 2)}`).join('\n\n');
  $('#traceDlg').showModal();
});

await Promise.all([loadDocs(), loadUsage()]);

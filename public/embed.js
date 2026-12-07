/*
 * Embeddable assistant widget.
 *   <script src="https://YOUR_HOST/embed.js" data-assistant-token="ast_..." async></script>
 * Adds a floating chat button that opens the organization's assistant in an iframe.
 * The iframe isolates the widget from the host page (no access to host DOM/cookies and vice versa).
 */
(function () {
  var script = document.currentScript || document.querySelector('script[data-assistant-token]');
  if (!script) return;
  var token = script.getAttribute('data-assistant-token');
  if (!token) return console.error('[assistant] data-assistant-token attribute is missing');
  var origin = new URL(script.src).origin;
  var color = script.getAttribute('data-color') || '#2f5bea';

  var btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Open assistant');
  btn.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  btn.style.cssText = 'position:fixed;right:20px;bottom:20px;width:58px;height:58px;border-radius:50%;border:0;background:' + color + ';box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer;z-index:2147483646;display:grid;place-items:center';

  var frame = document.createElement('iframe');
  frame.src = origin + '/a/' + encodeURIComponent(token) + '?embed=1';
  frame.title = 'AI assistant';
  frame.setAttribute('loading', 'lazy');
  frame.style.cssText = 'position:fixed;right:20px;bottom:90px;width:min(400px,calc(100vw - 40px));height:min(620px,calc(100vh - 120px));border:0;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.25);z-index:2147483647;display:none;background:#fff';

  var open = false;
  btn.addEventListener('click', function () {
    open = !open;
    frame.style.display = open ? 'block' : 'none';
    btn.setAttribute('aria-label', open ? 'Close assistant' : 'Open assistant');
  });

  function mount() {
    document.body.appendChild(frame);
    document.body.appendChild(btn);
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();

const output = document.querySelector('#result');
document.querySelector('#inspect').addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = new URL(tab.url);
    if (url.origin !== 'https://www.flycreative.in' || !url.pathname.startsWith('/b2bweb/')) {
      throw new Error('Only https://www.flycreative.in/b2bweb/ pages are allowed.');
    }
    const frames = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      world: 'ISOLATED',
      func: async () => {
        if (location.origin !== 'https://www.flycreative.in') return { skipped: 'Different origin' };
        const attrs = (el, names) => Object.fromEntries(names.map(name => [name, el.getAttribute(name)]));
        const fields = [];
        let openShadowRoots = 0;
        function scan(root, context) {
          for (const el of root.querySelectorAll('input')) {
            const type = el.type;
            if (!['text', 'email', 'password', 'tel'].includes(type)) continue;
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            const selectors = [];
            if (el.id) selectors.push('#' + CSS.escape(el.id));
            if (el.name) selectors.push('input[name="' + CSS.escape(el.name) + '"]');
            fields.push({
              context,
              attributes: attrs(el, ['id', 'name', 'type', 'placeholder', 'autocomplete', 'aria-label', 'required', 'readonly', 'disabled', 'ng-model', 'data-ng-model', 'maxlength', 'inputmode', 'ng-change', 'ng-keyup', 'ng-model-options']),
              visible: rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
              form: el.form ? attrs(el.form, ['id', 'name', 'method']) : null,
              selectors: selectors.map(selector => ({ selector, matchesInRoot: root.querySelectorAll(selector).length })),
              candidate: type === 'password' ? 'password' : /email|user|login|mobile|phone/i.test([el.id, el.name, el.type, el.getAttribute('placeholder'), el.autocomplete].join(' ')) ? 'login-identifier' : 'other-text'
            });
          }
          for (const el of root.querySelectorAll('*')) if (el.shadowRoot) {
            openShadowRoots++;
            scan(el.shadowRoot, context + ' > open-shadow-root');
          }
        }
        scan(document, 'document');
        return {
          cancelControls: [...document.querySelectorAll('button,a,input[type="button"]')].filter(el => /^cancel$/i.test((el.textContent || el.getAttribute('value') || '').trim())).map(el => ({ tag: el.tagName, attributes: attrs(el, ['id', 'class', 'type', 'data-dismiss', 'data-bs-dismiss', 'ng-click', 'onclick']), ancestors: [el.parentElement, el.parentElement?.parentElement, el.parentElement?.parentElement?.parentElement].filter(Boolean).map(parent => attrs(parent, ['id','class','role'])) })),
          inspectedAt: new Date().toISOString(),
          page: location.origin + location.pathname,
          readyState: document.readyState,
          fields,
          openShadowRoots,
          iframes: [...document.querySelectorAll('iframe')].map(el => {
            let origin = null;
            try { origin = new URL(el.getAttribute('src') || '', location.href).origin; } catch {}
            return { id: el.id, origin, sameOrigin: origin === location.origin };
          }),
          limitations: ['Closed shadow roots are inaccessible.', 'Cross-origin frames are not granted access by this extension.', 'Values and full HTML are intentionally excluded.']
        };
      }
    });
    const summary = document.querySelector('#summary');
    summary.replaceChildren();
    for (const frame of frames) for (const field of (frame.result?.fields || []).filter(field => field.visible)) {
      const line = document.createElement('p');
      line.textContent = JSON.stringify({ frame: frame.frameId, id: field.attributes.id, name: field.attributes.name, type: field.attributes.type, ngModel: field.attributes['ng-model'], maxlength: field.attributes.maxlength, inputmode: field.attributes.inputmode, visible: field.visible, selectors: field.selectors });
      summary.append(line);
    }
    for (const frame of frames) for (const control of frame.result?.cancelControls || []) { const line = document.createElement('p'); line.textContent = JSON.stringify(control); summary.append(line); }
    output.textContent = JSON.stringify({ status: 'inspection-completed', frames: frames.map(({ frameId, result }) => ({ frameId, result })) }, null, 2);
  } catch (error) {
    for (const frame of frames) for (const control of frame.result?.cancelControls || []) { const line = document.createElement('p'); line.textContent = JSON.stringify(control); summary.append(line); }
    output.textContent = JSON.stringify({ status: 'inspection-error', message: error.message }, null, 2);
  }
});

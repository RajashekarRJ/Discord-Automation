// Static clipboard text only. Never execute this script inside OrbitSentry.
export const DISCORD_SESSION_SCRIPT = `window.webpackChunkdiscord_app.push([
    [Symbol()],
    {},
    req => {
        if (!req.c) return;
        for (let m of Object.values(req.c)) {
            try {
                if (!m.exports || m.exports === window) continue;
                if (m.exports?.getToken) return copy(m.exports.getToken());
                for (let ex in m.exports) {
                    if (m.exports?.[ex]?.getToken && m.exports[ex][Symbol.toStringTag] !== 'IntlMessagesProxy') return copy(m.exports[ex].getToken());
                }
            } catch {}
        }
    },
]);
window.webpackChunkdiscord_app.pop();
console.log('%cWorked!', 'font-size: 50px');
console.log(\`%cYou now have your token in the clipboard!\`, 'font-size: 16px');

(() => {
  // 1. Retrieve the Discord authorization token via webpack
  let authorization = null;
  try {
    window.webpackChunkdiscord_app.push([
      [Symbol()],
      {},
      req => {
        if (!req.c) return;
        for (let m of Object.values(req.c)) {
          try {
            if (!m.exports || m.exports === window) continue;
            if (m.exports?.getToken) {
              authorization = m.exports.getToken();
              return;
            }
            for (let ex in m.exports) {
              if (m.exports?.[ex]?.getToken && m.exports[ex][Symbol.toStringTag] !== 'IntlMessagesProxy') {
                authorization = m.exports[ex].getToken();
                return;
              }
            }
          } catch {}
        }
      },
    ]);
    window.webpackChunkdiscord_app.pop();
  } catch (e) {
    console.warn('Webpack method failed, trying localStorage fallback.');
  }

  // Fallback: try localStorage (may require mobile emulation)
  if (!authorization) {
    try {
      const iframe = document.createElement('iframe');
      document.body.appendChild(iframe);
      authorization = JSON.parse(iframe.contentWindow.localStorage.token);
      iframe.remove();
    } catch (e) {
      console.warn('Could not retrieve token from localStorage either.');
    }
  }

  // 2. Parse cookies into an array of objects
  const cookies = document.cookie.split('; ').filter(Boolean).map(cookie => {
    const [name, ...valueParts] = cookie.split('=');
    return { name, value: valueParts.join('=') };
  });

  // 3. Build the final JSON and copy it using DevTools copy()
  const jsonString = JSON.stringify({ authorization, cookies }, null, 2);
  copy(jsonString); // DevTools-native copy function
  console.log('%c✅ Copied to clipboard!', 'color: #43b581; font-size: 24px; font-weight: bold;');
  console.log('%c Successful', 'color: green; font-size:36px; font-weight:bold;');
  console.log(jsonString);
})();`;

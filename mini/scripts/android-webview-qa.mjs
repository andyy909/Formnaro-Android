export function isAppPage(tab) {
  if (typeof tab?.url !== 'string' || !URL.canParse(tab.url)) return false;
  const url = new URL(tab.url);
  return url.origin === 'https://appassets.androidplatform.net' &&
    url.pathname === '/assets/index.html' && !url.username && !url.password;
}

export function settleReply(pending, data) {
  if (!Number.isSafeInteger(data?.id) || data.id < 1) return;
  const request = pending.get(data.id);
  if (!request) return;
  pending.delete(data.id);
  clearTimeout(request.timer);
  if (data.error) request.reject(Error(JSON.stringify(data.error)));
  else request.resolve(data.result);
}

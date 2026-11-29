// Stand-in for @openchamber/sdk's connectHost, used only by the local preview.
// It forwards serviceRequest to the preview server, which proxies to the real
// built service. Everything else from the SDK (the UI kit) is the real thing.

const theme = (mode: 'dark' | 'light') => ({
  mode,
  tokens: mode === 'dark'
    ? { background: '#17171a', foreground: '#ececf1', border: '#33333a', elevated: '#1f1f24', elevatedForeground: '#ececf1', muted: '#9a9aa5', mutedSurface: '#2c2c33', primary: '#7c8cff', primaryForeground: '#0d0d12', primaryText: '#a9b3ff', success: '#3fb37f', successText: '#6fd3a4', warning: '#d9a13b', warningText: '#f0c674', error: '#e5534b', errorText: '#ff8b84', info: '#4c9aff', infoText: '#8dbdff', hover: '#26262c', active: '#2e2e35', focus: '#7c8cff', selection: '#3a3f6b', selectionForeground: '#ffffff', subtle: '#202026', radius: '8px', font: '-apple-system, system-ui, sans-serif', mono: 'ui-monospace, monospace', fontSize: '0.875rem' }
    : { background: '#ffffff', foreground: '#1b1b1f', border: '#e2e2e8', elevated: '#fafafb', elevatedForeground: '#1b1b1f', muted: '#6b6b76', mutedSurface: '#ececf1', primary: '#4655e0', primaryForeground: '#ffffff', primaryText: '#3340c4', success: '#1f9d63', successText: '#137a4b', warning: '#c98a14', warningText: '#8f610a', error: '#d23f36', errorText: '#a8241c', info: '#2f7de1', infoText: '#1f5fb3', hover: '#f2f2f5', active: '#e9e9ee', focus: '#4655e0', selection: '#dde1ff', selectionForeground: '#111111', subtle: '#f6f6f8', radius: '8px', font: '-apple-system, system-ui, sans-serif', mono: 'ui-monospace, monospace', fontSize: '0.875rem' },
});

export const connectHost = () => {
  const mode = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark';
  return {
    onReady: (listener: (ctx: unknown) => void) => {
      setTimeout(() => listener({ surface: location.pathname.startsWith('/status/') ? 'status' : 'panel', theme: theme(mode), device: { kind: 'desktop' } }), 0);
      return () => undefined;
    },
    onServiceEvent: () => () => undefined,
    setBadge: async () => undefined,
    setStatusControls: async () => undefined,
    onStatusControl: () => () => undefined,
    setHeight: async (height: number) => { document.documentElement.dataset.requestedHeight = String(height); },
    serviceRequest: async (request: { method: string; path: string; body?: string }) => {
      const res = await fetch(`/svc${request.path}`, { method: request.method, body: request.body, headers: { 'content-type': 'application/json' } });
      return { status: res.status, body: await res.text() };
    },
  };
};

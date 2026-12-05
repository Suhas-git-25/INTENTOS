import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client.js';

export function ChaosToggle() {
  const isDev = new URLSearchParams(window.location.search).get('dev') === '1';
  const [mode, setMode] = useState<'none' | 'gateway_timeout' | 'verify_fail'>('none');
  const [disabled, setDisabled] = useState(false);

  useEffect(() => {
    if (!isDev) return;
    void apiFetch<{ mode: 'none' | 'gateway_timeout' | 'verify_fail' }>('/api/dev/chaos')
      .then((r) => setMode(r.mode))
      .catch(() => setDisabled(true));
  }, [isDev]);

  if (!isDev || disabled) return null;

  const handleChange = async (nextMode: 'none' | 'gateway_timeout' | 'verify_fail') => {
    setMode(nextMode);
    try {
      await apiFetch('/api/dev/chaos', {
        method: 'POST',
        body: JSON.stringify({ mode: nextMode }),
      });
    } catch {
      setDisabled(true);
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <label htmlFor="chaos-select" className="text-[11px] font-medium text-amber-700">
        Chaos:
      </label>
      <select
        id="chaos-select"
        value={mode}
        onChange={(e) =>
          void handleChange(e.target.value as 'none' | 'gateway_timeout' | 'verify_fail')
        }
        className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900"
      >
        <option value="none">none</option>
        <option value="gateway_timeout">gateway_timeout</option>
        <option value="verify_fail">verify_fail</option>
      </select>
    </div>
  );
}

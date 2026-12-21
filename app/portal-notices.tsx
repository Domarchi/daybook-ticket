'use client';
import { Info, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { currentWorkspaceId } from '@/lib/workspace-client';
import { workspaceApiPath } from '@/lib/workspace-model';

type Notice = { id: string; text: string; kind: 'service' | 'info' };

/**
 * Notices the owner sent from the Centro de control (lib/control-campaigns.ts). Shown above the content until the
 * person presses «Entendido». Quiet when there are none or the feature is not installed.
 */
export function PortalNotices() {
  const [notices, setNotices] = useState<Notice[]>([]);
  useEffect(() => {
    let alive = true;
    fetch(workspaceApiPath('/api/notices', currentWorkspaceId()), { cache: 'no-store' })
      .then(response => (response.ok ? response.json() : { notices: [] }))
      .then(data => {
        if (alive && Array.isArray(data?.notices)) setNotices(data.notices);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!notices.length) return null;
  const dismiss = (id: string) => {
    setNotices(list => list.filter(notice => notice.id !== id));
    void fetch(workspaceApiPath('/api/notices', currentWorkspaceId()), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => undefined);
  };
  return (
    <div className="portal-notices" role="region" aria-label="Avisos">
      {notices.map(notice => (
        <div className="portal-notice" key={notice.id} role="status">
          <Info size={18} aria-hidden="true" />
          <span>{notice.text}</span>
          <button type="button" onClick={() => dismiss(notice.id)}>
            Entendido
          </button>
          <button
            type="button"
            className="portal-notice-close"
            aria-label="Cerrar aviso"
            onClick={() => dismiss(notice.id)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

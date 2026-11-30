'use client';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/studio/button';
import { useErrorText } from '@/i18n/client/use-error-text';
import { orpc } from '@/lib/orpc';

type Report = Awaited<ReturnType<typeof orpc.academyLibrarySync.unmatched>>;
export function UnmatchedMaterials({
  academyId,
  courseId,
  initial,
  canResolve,
}: {
  academyId: string;
  courseId: string;
  initial: Report;
  canResolve: boolean;
}) {
  const { t } = useTranslation('library-sync');
  const errorText = useErrorText();
  const [report, setReport] = React.useState(initial);
  const [selected, setSelected] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [checked, setChecked] = React.useState<string[]>([]);
  const [search, setSearch] = React.useState('');
  const [localSearch, setLocalSearch] = React.useState('');
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [limit, setLimit] = React.useState(30);
  const candidates = new Map(report.candidates.map((c) => [c.id, c]));
  const visible = report.nodes.filter((n) =>
    n.path.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const choices = report.candidates.filter((c) =>
    c.title
      .toLocaleLowerCase()
      .includes(localSearch.trim().toLocaleLowerCase()),
  );
  async function save(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e);
    }
    try {
      setReport(
        await orpc.academyLibrarySync.unmatched({ academyId, courseId }),
      );
    } catch (e) {
      setError(e);
    } finally {
      setChecked([]);
      setExpanded(null);
      setSelected({});
      setBusy(false);
    }
  }
  function resolve(nodeKey: string) {
    const value = selected[nodeKey];
    if (!value) return;
    return save(() =>
      orpc.academyLibrarySync.resolveLink({
        academyId,
        courseId,
        nodeKey,
        localId: value === 'deleted' || value === 'new' ? null : value,
        action:
          value === 'new'
            ? 'ADD'
            : value === 'deleted'
              ? 'KEEP_DELETED'
              : 'MATCH',
        expectedHash: report.hash,
      }),
    );
  }
  function confirm() {
    const chosen = new Set(checked);
    const matches = report.nodes.flatMap((n) =>
      chosen.has(n.nodeKey) && n.suggestedLocalId
        ? [{ nodeKey: n.nodeKey, localId: n.suggestedLocalId }]
        : [],
    );
    return save(() =>
      orpc.academyLibrarySync.resolveMatches({
        academyId,
        courseId,
        expectedHash: report.hash,
        matches,
      }),
    );
  }
  return (
    <section className="mb-5 space-y-3 rounded-card border border-border bg-card p-4">
      <h2 className="font-bold">{t('legacy.title')}</h2>
      {error ? <p role="alert">{errorText(error)}</p> : null}
      {!report.nodes.length ? (
        <p role="status">{t('legacy.done')}</p>
      ) : (
        <>
          <p className="text-sm text-sub">{t('legacy.description')}</p>
          <div className="flex flex-wrap gap-2">
            <input
              type="search"
              aria-label={t('legacy.search')}
              placeholder={t('legacy.search')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(30);
              }}
              className="rounded border border-border p-2"
            />
          </div>
          {canResolve && (
            <Button
              disabled={busy || !checked.length}
              onClick={() => void confirm()}
            >
              {t('legacy.confirm', { count: checked.length })}
            </Button>
          )}
          <ul className="divide-y divide-border">
            {visible.slice(0, limit).map((n) => (
              <li key={n.nodeKey} className="space-y-2 py-3">
                <p className="text-sm font-semibold">
                  {n.path} · {n.materialType ?? n.kind}
                </p>
                {n.suggestedLocalId && (
                  <label className="flex items-center gap-2 text-sm">
                    {canResolve && (
                      <input
                        type="checkbox"
                        checked={checked.includes(n.nodeKey)}
                        disabled={
                          busy ||
                          (!checked.includes(n.nodeKey) &&
                            checked.length >= 200)
                        }
                        onChange={(e) =>
                          setChecked(
                            e.target.checked
                              ? [...checked, n.nodeKey]
                              : checked.filter((k) => k !== n.nodeKey),
                          )
                        }
                      />
                    )}
                    {t('legacy.suggested', {
                      path: candidates.get(n.suggestedLocalId)?.title,
                    })}
                  </label>
                )}
                <Button
                  variant="outline"
                  aria-expanded={expanded === n.nodeKey}
                  onClick={() => {
                    setExpanded(expanded === n.nodeKey ? null : n.nodeKey);
                    setLocalSearch('');
                    setSelected({});
                  }}
                >
                  {t('legacy.candidates')}
                </Button>
                {expanded === n.nodeKey && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="search"
                      aria-label={t('legacy.search_local')}
                      placeholder={t('legacy.search_local')}
                      value={localSearch}
                      onChange={(e) => {
                        setLocalSearch(e.target.value);
                        setSelected({});
                      }}
                      className="rounded border border-border p-2"
                    />
                    <select
                      className="max-w-full rounded border border-border bg-card p-2 text-sm"
                      aria-label={t('legacy.choose', { title: n.title })}
                      disabled={busy}
                      value={selected[n.nodeKey] ?? ''}
                      onChange={(e) =>
                        setSelected({
                          ...selected,
                          [n.nodeKey]: e.target.value,
                        })
                      }
                    >
                      <option value="">{t('legacy.select')}</option>
                      {choices
                        .filter(
                          (c) =>
                            n.parentKey &&
                            c.parentKey &&
                            c.kind === n.kind &&
                            c.materialType === n.materialType,
                        )
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title} · {c.materialType ?? c.kind}
                          </option>
                        ))}
                      {canResolve && (
                        <option value="new">{t('legacy.add')}</option>
                      )}
                      {canResolve && (
                        <option value="deleted">{t('legacy.deleted')}</option>
                      )}
                    </select>
                    {canResolve && (
                      <Button
                        disabled={busy || !selected[n.nodeKey]}
                        onClick={() => void resolve(n.nodeKey)}
                      >
                        {t('legacy.save')}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {!visible.length && <p role="status">{t('legacy.no_results')}</p>}
          {visible.length > limit && (
            <Button variant="outline" onClick={() => setLimit(limit + 30)}>
              {t('legacy.more')}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

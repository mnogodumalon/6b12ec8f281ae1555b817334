import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { IconCalendarPlus, IconChecklist, IconClockHour4, IconCalendarCheck, IconCalendarOff, IconUsers, IconAlertTriangle } from '@tabler/icons-react';
import type { DashboardData } from '@/hooks/useDashboardData';
import { useEntityCrud } from '@/components/EntityCrud';
import type { Termine } from '@/types/app';
import { lookupOption } from '@/types/app';
import { LivingAppsService, extractRecordId } from '@/services/livingAppsService';
import { formatDateTime, lookupKey } from '@/lib/formatters';
import { tx, appLabel, dateFnsLocale } from '@/i18n';
import { useClock, gruss, namen, undoToast } from '@/lib/polish';
import { countOf } from '@/config/plan';
import { DashboardGrid } from '@/components/DashboardGrid';
import { WorkList } from '@/components/WorkList';
import { HeroBanner } from '@/components/HeroBanner';
import { StatStrip, StatStripItem } from '@/components/StatCard';
import { Button } from '@/components/ui/button';
import {
  CalendarWidget, useCalendar, type CalendarEvent, type CalendarTone,
} from '@/components/widgets/CalendarWidget';
import { ChartWidget, type ChartRow } from '@/components/widgets/ChartWidget';
import type { Mitglieder } from '@/types/app';

// Analyse: Termine sind zeitgebunden → CalendarWidget ist die Hauptfläche (abgesagte grau),
// Anwesenheit wird als Gruppen je Termin darunter gezeigt, Stimmen als ChartWidget (Donut).
// Hero: nur wenn ein vergangener Termin ohne Anwesenheitserfassung existiert.
// Layout: variant="split", StatStrip mit Status-Filtern, Mobile: Aside (Arbeitsliste) vor dem Kalender.

type StatusFilter = 'in_planung' | 'fest' | 'abgesagt';
const FLOW_HASH = '#/intents/anwesenheit-erfassen';

export default function DashboardOverview({ data }: { data: DashboardData }) {
  const { mitglieder, termine, anwesenheiten, setTermine, fetchAll } = data;
  const clock = useClock();
  const cal = useCalendar({ initialView: 'month' });
  const [filter, setFilter] = useState<StatusFilter | null>(null);

  // Shared advance helper: in Planung → Fest (optimistic + Undo)
  const advance = (t: Termine): string | undefined => {
    if (lookupKey(t.fields.status) !== 'in_planung') return undefined;
    const before = t.fields.status;
    setTermine(prev => prev.map(x => x.record_id === t.record_id
      ? { ...x, fields: { ...x.fields, status: lookupOption('termine', 'status', 'fest') } } : x));
    LivingAppsService.updateTermineEntry(t.record_id, { status: 'fest' })
      .then(() => undoToast(tx`${t.fields.titel ?? ''} ist jetzt fest`, () => {
        setTermine(prev => prev.map(x => x.record_id === t.record_id ? { ...x, fields: { ...x.fields, status: before } } : x));
        void LivingAppsService.updateTermineEntry(t.record_id, { status: lookupKey(before) ?? 'in_planung' }).catch(() => fetchAll());
      }))
      .catch(() => fetchAll());
    return undefined;
  };

  const crud = useEntityCrud(data, {
    footer: top => top.type === 'termine' && lookupKey(top.record.fields.status) === 'in_planung'
      ? { label: tx('Auf „Fest“ setzen'), onClick: () => advance(top.record) }
      : undefined,
  });
  const enrichedAnwesenheiten = crud.enriched.anwesenheiten;

  const nowKey = format(clock, "yyyy-MM-dd'T'HH:mm");
  const statusOf = (t: Termine) => lookupKey(t.fields.status);

  const sortedAsc = useMemo(
    () => [...termine].filter(t => t.fields.beginn).sort((a, b) => (a.fields.beginn ?? '').localeCompare(b.fields.beginn ?? '')),
    [termine],
  );
  const upcoming = sortedAsc.filter(t => (t.fields.ende ?? t.fields.beginn ?? '') >= nowKey && statusOf(t) !== 'abgesagt');
  const planned = upcoming.filter(t => statusOf(t) === 'in_planung');
  const fest = upcoming.filter(t => statusOf(t) === 'fest');
  const cancelled = sortedAsc.filter(t => statusOf(t) === 'abgesagt');

  // attendance grouped per Termin
  const byTermin = useMemo(() => {
    const m = new Map<string, typeof enrichedAnwesenheiten>();
    enrichedAnwesenheiten.forEach(a => {
      const id = extractRecordId(a.fields.termin);
      if (!id) return;
      m.set(id, [...(m.get(id) ?? []), a]);
    });
    return m;
  }, [enrichedAnwesenheiten]);

  const past = sortedAsc.filter(t => (t.fields.beginn ?? '') <= nowKey && statusOf(t) !== 'abgesagt').reverse();
  const lastTermin = past[0];
  const unrecorded = past.filter(t => !byTermin.has(t.record_id));
  const lastRecords = lastTermin ? byTermin.get(lastTermin.record_id) ?? [] : [];
  const lastGroups = {
    anwesend: lastRecords.filter(a => lookupKey(a.fields.teilnahme) === 'anwesend'),
    entschuldigt: lastRecords.filter(a => lookupKey(a.fields.teilnahme) === 'entschuldigt'),
    unentschuldigt: lastRecords.filter(a => lookupKey(a.fields.teilnahme) === 'unentschuldigt'),
  };
  const quote = lastRecords.length ? Math.round((lastGroups.anwesend.length / lastRecords.length) * 100) : null;

  const groupedTermine = [...sortedAsc].filter(t => byTermin.has(t.record_id)).reverse().slice(0, 8);

  const toneOf = (t: Termine): CalendarTone => {
    const k = statusOf(t);
    return k === 'fest' ? 'success' : k === 'in_planung' ? 'warning' : 'default';
  };
  const events: CalendarEvent[] = sortedAsc
    .filter(t => !filter || statusOf(t) === filter)
    .map(t => ({
      id: `termine:${t.record_id}`,
      start: t.fields.beginn!,
      end: t.fields.ende,
      title: statusOf(t) === 'abgesagt' ? <span className="line-through opacity-60">{t.fields.titel}</span> : t.fields.titel,
      subtitle: t.fields.ort,
      tone: toneOf(t),
    }));

  const memberRows: ChartRow<Mitglieder>[] = mitglieder.map(m => ({ id: `mitglieder:${m.record_id}`, data: m }));

  const nextTermin = upcoming[0];
  const context = nextTermin
    ? tx`Nächster Termin: ${nextTermin.fields.titel ?? ''} am ${format(parseISO(nextTermin.fields.beginn!), 'EEE d. MMM, HH:mm', { locale: dateFnsLocale() })}.`
    : tx`Aktuell ist kein Termin geplant — leg den nächsten an.`;

  const openTermin = (id: string) => { const t = termine.find(x => x.record_id === id); if (t) crud.termine.openDetail(t); };

  const nameList = (xs: typeof lastRecords) => xs.map(a => a.mitgliedName).filter(Boolean).join(', ');

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{gruss(clock)}</h1>
          <p className="text-sm text-muted-foreground">{context}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><a href={FLOW_HASH}><IconChecklist size={16} className="shrink-0" />{tx('Anwesenheit erfassen')}</a></Button>
          {crud.termine.canWrite && (
            <Button onClick={() => crud.termine.openCreate({ status: 'in_planung' })}>
              <IconCalendarPlus size={16} className="shrink-0" />{tx('Termin anlegen')}
            </Button>
          )}
        </div>
      </div>

      <DashboardGrid
        variant="split"
        hero={unrecorded.length > 0 && (
          <HeroBanner
            icon={<IconAlertTriangle size={18} />}
            action={{ label: tx('Anwesenheit erfassen'), onClick: () => { window.location.hash = FLOW_HASH.slice(1); } }}
          >
            <b>{unrecorded[0].fields.titel}</b> ({formatDateTime(unrecorded[0].fields.beginn)}){' '}
            {unrecorded.length > 1
              ? tx`und ${countOf('termine', unrecorded.length - 1, appLabel('termine'))} weitere ohne Anwesenheitsliste.`
              : tx`hat noch keine Anwesenheitsliste.`}
          </HeroBanner>
        )}
        kpis={(
          <StatStrip>
            <StatStripItem
              title={tx('Fest')} value={fest.length}
              icon={<IconCalendarCheck size={16} className="text-muted-foreground" />}
              tone={filter === 'fest' ? 'success' : 'default'}
              onClick={() => setFilter(f => f === 'fest' ? null : 'fest')} active={filter === 'fest'}
            />
            <StatStripItem
              title={tx('In Planung')} value={planned.length}
              icon={<IconClockHour4 size={16} className="text-muted-foreground" />}
              tone={planned.length > 0 ? 'warning' : 'default'}
              onClick={() => setFilter(f => f === 'in_planung' ? null : 'in_planung')} active={filter === 'in_planung'}
            />
            <StatStripItem
              title={tx('Abgesagt')} value={cancelled.length}
              icon={<IconCalendarOff size={16} className="text-muted-foreground" />}
              onClick={() => setFilter(f => f === 'abgesagt' ? null : 'abgesagt')} active={filter === 'abgesagt'}
            />
            {quote !== null && (
              <StatStripItem
                title={tx('Anwesend beim letzten Termin')} value={`${quote} %`}
                icon={<IconUsers size={16} className="text-muted-foreground" />}
                tone={quote < 60 ? 'warning' : 'default'}
              />
            )}
          </StatStrip>
        )}
        aside={(
          <>
            <WorkList
              title={tx('Zu bestätigen')}
              icon={<IconClockHour4 size={16} />}
              items={planned.map(t => ({
                id: t.record_id,
                title: t.fields.titel ?? '',
                secondLine: <><span className="font-medium text-amber-600">{tx('In Planung')}</span><span className="text-muted-foreground"> · {formatDateTime(t.fields.beginn)}</span></>,
                action: { label: tx('Fest setzen'), onClick: () => { advance(t); } },
              }))}
              onItemClick={openTermin}
              empty={{
                text: nextTermin ? tx`Alles bestätigt — nächster Termin: ${nextTermin.fields.titel ?? ''}` : tx`Keine Termine in Planung.`,
                action: crud.termine.canWrite ? { label: tx('Termin anlegen'), onClick: () => crud.termine.openCreate({ status: 'in_planung' }) } : undefined,
              }}
            />
            <ChartWidget<Mitglieder>
              title={tx('Mitglieder je Stimme')}
              rows={memberRows}
              dimension={{ kind: 'category', accessor: r => r.data.fields.stimme, label: tx('Stimme'), mark: 'donut' }}
            />
          </>
        )}
        primary={(
          <CalendarWidget
            events={events}
            view={cal.view}
            referenceDate={cal.cursor}
            locale={dateFnsLocale()}
            onViewChange={cal.setView}
            onCursorChange={cal.setCursor}
            onEventClick={ev => openTermin(ev.id.split(':')[1] ?? '')}
            onEmptyClick={crud.termine.canWrite ? (date => crud.termine.openCreate({
              beginn: format(date, "yyyy-MM-dd'T'HH:mm"), status: 'in_planung',
            })) : undefined}
          />
        )}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-[27px] bg-card p-5 shadow-lg overflow-hidden space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{tx('Letzter Termin — wer war dabei')}</h2>
          {lastTermin ? (
            <>
              <button type="button" onClick={() => crud.termine.openDetail(lastTermin)} className="text-left min-w-0">
                <div className="font-semibold truncate">{lastTermin.fields.titel}</div>
                <div className="text-sm text-muted-foreground truncate">{formatDateTime(lastTermin.fields.beginn)}{lastTermin.fields.ort ? ` · ${lastTermin.fields.ort}` : ''}</div>
              </button>
              {lastRecords.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tx('Für diesen Termin ist noch keine Anwesenheit erfasst.')}</p>
              ) : (
                <div className="space-y-2 text-sm">
                  <p><span className="font-medium text-emerald-600">{tx('Anwesend')} ({lastGroups.anwesend.length})</span>{lastGroups.anwesend.length ? `: ${namen(lastGroups.anwesend.map(a => a.mitgliedName), 40)}` : ''}</p>
                  <p><span className="font-medium text-amber-600">{tx('Entschuldigt')} ({lastGroups.entschuldigt.length})</span>{lastGroups.entschuldigt.length ? `: ${nameList(lastGroups.entschuldigt)}` : ''}</p>
                  <p><span className="font-medium text-destructive">{tx('Unentschuldigt gefehlt')} ({lastGroups.unentschuldigt.length})</span>{lastGroups.unentschuldigt.length ? `: ${nameList(lastGroups.unentschuldigt)}` : ''}</p>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{tx('Noch kein vergangener Termin.')}</p>
          )}
        </section>

        <section className="rounded-[27px] bg-card p-5 shadow-lg overflow-hidden space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{tx('Anwesenheit nach Termin')}</h2>
          {groupedTermine.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tx('Sobald Anwesenheiten erfasst sind, erscheinen sie hier je Termin.')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {groupedTermine.map(t => {
                const recs = byTermin.get(t.record_id) ?? [];
                const n = (k: string) => recs.filter(a => lookupKey(a.fields.teilnahme) === k).length;
                const missing = recs.filter(a => lookupKey(a.fields.teilnahme) !== 'anwesend');
                return (
                  <li key={t.record_id}>
                    <button type="button" onClick={() => crud.termine.openDetail(t)} className={`w-full py-2.5 text-left hover:bg-muted/40 rounded-lg px-2 ${statusOf(t) === 'abgesagt' ? 'opacity-60' : ''}`}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-medium truncate min-w-0">{t.fields.titel}</span>
                        <span className="text-xs text-muted-foreground">{formatDateTime(t.fields.beginn)}</span>
                      </div>
                      <div className="text-xs">
                        <span className="text-emerald-600 font-medium">{n('anwesend')} {tx('anwesend')}</span>
                        <span className="text-muted-foreground"> · </span>
                        <span className="text-amber-600 font-medium">{n('entschuldigt')} {tx('entschuldigt')}</span>
                        <span className="text-muted-foreground"> · </span>
                        <span className="text-destructive font-medium">{n('unentschuldigt')} {tx('gefehlt')}</span>
                      </div>
                      {missing.length > 0 && (
                        <div className="text-xs text-muted-foreground truncate">{tx('Fehlten:')} {namen(missing.map(a => a.mitgliedName), 4)}</div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {crud.surfaces}
    </div>
  );
}

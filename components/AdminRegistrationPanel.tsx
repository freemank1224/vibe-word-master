import { useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { adminService, type RegistrationDay, type RegistrationPeriod, type RegistrationStats } from '../services/adminService';

const PERIODS: RegistrationPeriod[] = [30, 90, 365];
const REFRESH_MS = 15_000;
const CHART_WIDTH = 560;
const CHART_HEIGHT = 180;
const PLOT = { left: 58, right: 546, top: 12, bottom: 150 };

function RegistrationTrend({ history, locale }: { history: RegistrationDay[]; locale: string }) {
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const selectedIndex = history.findIndex(point => point.day === selectedDay);
  const index = selectedIndex < 0 ? history.length - 1 : selectedIndex;
  const selected = history[index];
  const isZh = locale === 'zh-CN';
  const number = new Intl.NumberFormat(locale);
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const formatDay = (day: string) => date.format(new Date(day));

  const lowest = Math.min(...history.map(point => point.total));
  const highest = Math.max(...history.map(point => point.total));
  const step = Math.max(1, Math.ceil((highest - lowest) / 4));
  const origin = Math.max(0, Math.floor(lowest / step) * step - (highest === lowest ? step : 0));
  const intervals = Math.max(3, Math.ceil((highest - origin) / step));
  const x = (offset: number) => PLOT.left + offset * (PLOT.right - PLOT.left) / (history.length - 1);
  const y = (total: number) => PLOT.bottom - (total - origin) * (PLOT.bottom - PLOT.top) / (intervals * step);
  const points = history.map((point, offset) => `${x(offset)},${y(point.total)}`).join(' ');
  const dates = Array.from({ length: 4 }, (_, tick) => Math.round(tick * (history.length - 1) / 3));

  return (
    <>
      <svg
        aria-hidden="true"
        className="block w-full"
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        onPointerMove={event => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const position = (event.clientX - bounds.left) * CHART_WIDTH / bounds.width;
          const offset = Math.round((position - PLOT.left) / (PLOT.right - PLOT.left) * (history.length - 1));
          setSelectedDay(history[Math.max(0, Math.min(history.length - 1, offset))].day);
        }}
      >
        {Array.from({ length: intervals + 1 }, (_, tick) => {
          const total = origin + step * tick;
          return (
            <g key={total}>
              <line x1={PLOT.left} x2={PLOT.right} y1={y(total)} y2={y(total)} stroke="#3b404b" />
              <text x={PLOT.left - 9} y={y(total) + 4} textAnchor="end" fill="#a9adba" fontSize={11}>
                {number.format(total)}
              </text>
            </g>
          );
        })}
        <polyline points={`${PLOT.left},${PLOT.bottom} ${points} ${PLOT.right},${PLOT.bottom}`} fill="#4a90e2" fillOpacity={0.12} />
        <polyline points={points} fill="none" stroke="#74baff" strokeWidth={2.5} strokeLinejoin="round" />
        <line x1={x(index)} x2={x(index)} y1={PLOT.top} y2={PLOT.bottom} stroke="#62758b" strokeDasharray="3 4" />
        <circle cx={x(index)} cy={y(selected.total)} r={4.5} fill="#a4d1ff" stroke="#252525" strokeWidth={2} />
        {dates.map((offset, tick) => (
          <text key={offset} x={x(offset)} y={PLOT.bottom + 20} textAnchor={tick === 0 ? 'start' : tick === 3 ? 'end' : 'middle'} fill="#a9adba" fontSize={11}>
            {formatDay(history[offset].day)}
          </text>
        ))}
      </svg>
      <label className="flex items-center gap-3 text-xs text-gray-300">
        <span className="shrink-0">{isZh ? '查看日期' : 'Inspect date'}</span>
        <input
          type="range"
          min={0}
          max={history.length - 1}
          step={1}
          value={index}
          aria-valuetext={`${selected.day} · ${number.format(selected.total)}`}
          onChange={event => setSelectedDay(history[Number(event.currentTarget.value)].day)}
          className="min-w-0 flex-1 accent-[#74baff]"
        />
      </label>
      <dl className="mt-3 grid grid-cols-4 gap-2 border-t border-[#3b3b3b] pt-3 text-xs">
        <div><dt className="text-gray-400">{isZh ? '日期' : 'Date'}</dt><dd className="mt-1">{selected.day}</dd></div>
        <div><dt className="text-gray-400">{isZh ? '注册总数' : 'Total'}</dt><dd className="mt-1">{number.format(selected.total)}</dd></div>
        <div><dt className="text-gray-400">{isZh ? '新增' : 'Added'}</dt><dd className="mt-1 text-emerald-300">{number.format(selected.added)}</dd></div>
        <div><dt className="text-gray-400">{isZh ? '移除' : 'Removed'}</dt><dd className="mt-1 text-rose-300">{number.format(selected.removed)}</dd></div>
      </dl>
    </>
  );
}

export function AdminRegistrationPanel() {
  const { isZh } = useLanguage();
  const locale = isZh ? 'zh-CN' : 'en-US';
  const [period, setPeriod] = useState<RegistrationPeriod>(30);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ period: RegistrationPeriod; snapshot: RegistrationStats } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    let timer: number;
    let request: AbortController | null = null;

    const load = async () => {
      if (disposed || document.hidden || request) return;
      window.clearTimeout(timer);
      request = new AbortController();
      setLoading(true);
      try {
        const snapshot = await adminService.getRegistrationStats(period, request.signal);
        if (!disposed) {
          setResult({ period, snapshot });
          setFailed(false);
        }
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        request = null;
        if (!disposed) {
          setLoading(false);
          if (!document.hidden) timer = window.setTimeout(load, REFRESH_MS);
        }
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) window.clearTimeout(timer);
      else void load();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    void load();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      request?.abort();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [period, refresh]);

  const snapshot = result?.snapshot;
  const trend = result?.period === period ? result.snapshot.history : null;
  const updatedAt = snapshot && new Intl.DateTimeFormat(locale, {
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Shanghai',
  }).format(new Date(snapshot.asOf));
  const trackingSince = snapshot && new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Shanghai',
  }).format(new Date(snapshot.trackingSince));

  return (
    <section className="space-y-3 font-body" aria-label={isZh ? '注册用户统计' : 'Registration statistics'}>
      <div className="flex items-start justify-between gap-4 rounded-xl border border-[#3b3b3b] bg-[#252525] px-4 py-3">
        <div>
          <h4 className="text-sm text-gray-300">{isZh ? '注册用户总数' : 'Total registered users'}</h4>
          <p className="mt-1 font-mono text-4xl tabular-nums text-[#a4d1ff]">
            {snapshot ? snapshot.total.toLocaleString(locale) : '—'}
          </p>
        </div>
        <div className="space-y-2 text-right">
          <button
            type="button"
            disabled={loading}
            onClick={() => setRefresh(previous => previous + 1)}
            className="rounded-md border border-[#555] px-3 py-1.5 text-xs text-white hover:bg-[#3b3b3b] disabled:opacity-60"
          >
            {loading ? (isZh ? '刷新中…' : 'Refreshing…') : (isZh ? '立即刷新' : 'Refresh now')}
          </button>
          <p className="text-xs text-gray-400">
            {updatedAt ? <time dateTime={snapshot.asOf}>{isZh ? `更新于 ${updatedAt}` : `Updated ${updatedAt}`}</time> : null}
          </p>
        </div>
      </div>

      {failed && (
        <p role="alert" className="rounded-md bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {snapshot
            ? (isZh ? '刷新失败，正在显示上次结果。' : 'Refresh failed. Showing the last successful result.')
            : (isZh ? '暂时无法读取注册统计。' : 'Registration statistics are unavailable.')}
        </p>
      )}

      <div className="rounded-xl border border-[#3b3b3b] bg-[#252525] px-4 py-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">{isZh ? '注册人数趋势' : 'Registration trend'}</h4>
          <div className="flex gap-1" role="group" aria-label={isZh ? '统计范围' : 'History range'}>
            {PERIODS.map(days => (
              <button
                key={days}
                type="button"
                aria-pressed={days === period}
                onClick={() => setPeriod(days)}
                className="rounded-md border border-transparent px-2 py-1 text-xs text-gray-300 hover:bg-[#353535] aria-pressed:border-[#527fac] aria-pressed:bg-[#24394d] aria-pressed:text-white"
              >
                {isZh ? `${days} 天` : `${days} days`}
              </button>
            ))}
          </div>
        </div>
        {trend ? <RegistrationTrend history={trend} locale={locale} /> : (
          <p className="grid min-h-44 place-items-center text-sm text-gray-400" role="status">
            {failed ? (isZh ? '历史数据暂不可用' : 'History unavailable') : (isZh ? '正在读取历史数据…' : 'Loading history…')}
          </p>
        )}
      </div>
      <p className="text-xs leading-relaxed text-gray-400">
        {isZh ? '按北京时间统计，标签页打开时每 15 秒自动刷新。' : 'Daily totals use Beijing time. Refreshes every 15 seconds while this tab is open.'}
        {trackingSince && (isZh
          ? ` ${trackingSince} 起记录注册和移除。此前历史按仍可查到的账户记录回溯。`
          : ` Registration and removal tracking began ${trackingSince}. Earlier totals are reconstructed from available account records.`)}
      </p>
    </section>
  );
}

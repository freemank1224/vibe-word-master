import { useCallback, useEffect, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { adminService, type ImageBackfillStatus } from '../services/adminService';
import './image-backfill-panel.css';

type BackfillAction = 'status' | 'start' | 'stop';

export function ImageBackfillPanel({ onSettled }: { onSettled: () => void }) {
  const { isZh } = useLanguage();
  const t = (en: string, zh: string) => isZh ? zh : en;
  const [snapshot, setSnapshot] = useState<ImageBackfillStatus | null>(null);
  const [pending, setPending] = useState<'start' | 'stop' | null>(null);
  const [readError, setReadError] = useState('');
  const [actionError, setActionError] = useState('');
  const inFlight = useRef<BackfillAction | null>(null);
  const revision = useRef(0);
  const previousSnapshot = useRef<ImageBackfillStatus | null>(null);

  const request = useCallback(async (action: BackfillAction) => {
    const reading = action === 'status';
    if (inFlight.current && (reading || inFlight.current !== 'status')) return;
    // Stop can supersede a status read. A late read must not restore “Running”.
    const currentRevision = ++revision.current;
    inFlight.current = action;
    if (!reading) {
      setPending(action);
      setActionError('');
    }
    try {
      const next = await adminService.imageBackfill(action);
      if (revision.current !== currentRevision) return;
      setSnapshot(next);
      setReadError('');
    } catch (error) {
      if (revision.current !== currentRevision) return;
      const message = error instanceof Error ? error.message : String(error);
      if (reading) setReadError(message);
      else setActionError(message);
    } finally {
      if (revision.current === currentRevision) {
        inFlight.current = null;
        if (!reading) setPending(null);
      }
    }
  }, []);

  useEffect(() => () => {
    revision.current++;
    inFlight.current = null;
  }, []);

  const active = snapshot?.state === 'running' || snapshot?.inFlight === true;
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void request('status');
    };
    refresh();
    const timer = window.setInterval(refresh, active ? 4_000 : 20_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [active, request]);

  useEffect(() => {
    const previous = previousSnapshot.current;
    previousSnapshot.current = snapshot;
    if (previous?.runId === snapshot?.runId && previous &&
        (previous.state === 'running' || previous.inFlight) && !active) onSettled();
  }, [active, snapshot, onSettled]);

  const running = snapshot?.state === 'running';
  const stopping = snapshot?.state === 'stopped' && snapshot.inFlight;
  const done = snapshot ? snapshot.generated + snapshot.skipped + snapshot.failed : 0;
  const batches = snapshot ? [...snapshot.batches].sort((left, right) => right.batch - left.batch) : [];
  const locale = isZh ? 'zh-CN' : 'en-US';
  const quantity = new Intl.NumberFormat(locale);
  const currency = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: snapshot?.currency || 'USD',
    currencyDisplay: 'code',
    maximumFractionDigits: 6,
  });
  const timestamp = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });
  const formatTime = (value: string) => timestamp.format(new Date(value));
  const latestBatch = batches[0];
  const statusLabels = {
    idle: t('Ready', '待启动'),
    running: t('Running', '运行中'),
    stopped: t('Stopped', '已停止'),
    completed: t('Completed', '已完成'),
  };
  const startLabel = snapshot?.state === 'stopped' ? t('Resume generation', '继续生图')
    : snapshot?.state === 'completed' ? t('Scan for missing images', '重新扫描缺图')
    : t('Start generation', '开始生图');
  const actionLabel = stopping || pending === 'stop' ? t('Stopping…', '正在停止…')
    : pending === 'start' ? t('Starting…', '正在启动…')
    : running ? t('Stop generation', '停止生图')
    : startLabel;
  const actionUnavailable = pending !== null || stopping;

  return (
    <section className="image-backfill-panel" aria-labelledby="image-backfill-heading">
      <div className="image-backfill-header">
        <div>
          <h4 id="image-backfill-heading">{t('Background image generation', '后台生图')}</h4>
          <p>{t('Add missing images to the shared vocabulary library.', '为所有用户添加的缺图词汇补齐共享图片。')}</p>
        </div>
        {snapshot ? (
          <button
            type="button"
            className={running || stopping ? 'image-backfill-stop' : 'image-backfill-start'}
            aria-disabled={actionUnavailable || undefined}
            onClick={() => { if (!actionUnavailable) void request(running ? 'stop' : 'start'); }}
          >
            {actionLabel}
          </button>
        ) : readError ? (
          <button type="button" className="image-backfill-start" onClick={() => void request('status')}>
            {t('Retry', '重试')}
          </button>
        ) : null}
      </div>
      {!snapshot && !readError ? <p role="status">{t('Loading generation status…', '正在读取生图进度…')}</p> : null}
      {snapshot ? (
        <>
          <div className="image-backfill-progress-heading">
            <span className="image-backfill-state" data-state={active ? 'running' : snapshot.state} role="status">
              {stopping ? t('Finishing current request', '正在等待当前请求结束') : statusLabels[snapshot.state]}
            </span>
            <span>{t('Processed', '已处理')} {quantity.format(done)} / {quantity.format(snapshot.total)}</span>
          </div>
          <progress aria-label={t('Words processed', '词汇处理进度')} max={Math.max(1, snapshot.total)} value={done} />
          <dl className="image-backfill-metrics">
            <div><dt>{t('Generated', '已生成')}</dt><dd>{quantity.format(snapshot.generated)}</dd></div>
            <div><dt>{t('Skipped', '已跳过')}</dt><dd>{quantity.format(snapshot.skipped)}</dd></div>
            <div><dt>{t('Failed', '失败')}</dt><dd>{quantity.format(snapshot.failed)}</dd></div>
            <div><dt>{t('Estimated total', '累计估算费用')}</dt><dd>{currency.format(snapshot.estimatedCost)}</dd></div>
          </dl>
          {snapshot.unpriced > 0 ? (
            <p>{t(
              `${quantity.format(snapshot.unpriced)} requests have no cost estimate yet.`,
              `另有 ${quantity.format(snapshot.unpriced)} 个请求的费用待确认。`,
            )}</p>
          ) : null}
          {active ? (
            <p>{t('Stopping prevents new requests. An image already in progress can finish and incur a charge.', '停止后将不再发送新请求，正在处理的图片可能继续完成并产生费用。')}</p>
          ) : null}
          <p className="sr-only" role="status">
            {latestBatch ? t(
              `Batch ${latestBatch.batch} recorded. ${latestBatch.generated} images generated. Estimated cost ${currency.format(latestBatch.estimatedCost)}.`,
              `已记录第 ${latestBatch.batch} 批，生成 ${latestBatch.generated} 张，估算费用 ${currency.format(latestBatch.estimatedCost)}。`,
            ) : ''}
          </p>
          {latestBatch ? (
            <div className="image-backfill-batches" tabIndex={0} role="region" aria-label={t('Batch reports', '分批进度报告')}>
              <table>
                <caption>{t('Batch reports', '分批进度报告')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('Batch', '批次')}</th>
                    <th scope="col">{t('Images', '生成张数')}</th>
                    <th scope="col">{t('Estimated cost', '估算费用')}</th>
                    <th scope="col">{t('Completed', '完成时间')}</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map(batch => (
                    <tr key={batch.batch}>
                      <th scope="row">{quantity.format(batch.batch)}</th>
                      <td>{quantity.format(batch.generated)}</td>
                      <td>
                        {currency.format(batch.estimatedCost)}
                        {batch.unpriced > 0 ? (
                          <small>{t(`${quantity.format(batch.unpriced)} unpriced`, `${quantity.format(batch.unpriced)} 个待确认`)}</small>
                        ) : null}
                      </td>
                      <td><time dateTime={batch.completedAt}>{formatTime(batch.completedAt)}</time></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p>{t('A report is recorded for every 10 generated images.', '每生成 10 张图片，记录一份进度与费用报告。')}</p>}
          {snapshot.updatedAt ? (
            <p className="image-backfill-updated">
              {t('Last update', '最近更新')} <time dateTime={snapshot.updatedAt}>{formatTime(snapshot.updatedAt)}</time>
            </p>
          ) : null}
        </>
      ) : null}
      {readError ? <p className="image-backfill-error" role="status">{t('Status update failed.', '进度更新失败。')} {readError}</p> : null}
      {actionError ? <p className="image-backfill-error" role="alert">{actionError}</p> : null}
    </section>
  );
}

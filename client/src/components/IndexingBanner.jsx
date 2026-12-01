export default function IndexingBanner({ file }) {
  const total = file.totalPages || 0;
  const done = file.pagesDone || 0;
  const waiting = file.status === 'queued';
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <div style={{
      padding: '8px 20px', borderBottom: '1px solid var(--border)',
      background: 'var(--accent-soft)', flexShrink: 0,
    }}>
      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px' }}>
          {waiting
            ? file.errorMessage || 'Waiting in the queue. You can read the PDF now.'
            : total
            ? `Indexing ${done} of ${total} pages (${pct}%). Chat unlocks when it finishes.`
            : 'Preparing...'}
      </p>
      <div style={{ height: '4px', background: 'var(--bg-active)', borderRadius: '2px' }}>
        <div style={{
          width: `${waiting ? 0 : pct}%`, height: '100%',
          background: 'var(--accent)', borderRadius: '2px', transition: 'width 0.4s ease',
        }} />
      </div>
    </div>
  );
}
import React, {useMemo} from 'react';

const RISK_COLORS = {
    critical: '#EF4444',
    high: '#F97316',
    review: '#EAB308',
    low: '#22C55E',
};

function QueueRow({tx, selectedId, onSelect}) {
    const isSelected = tx.transaction_id === selectedId;
    return (
        <button
            onClick={() => onSelect(tx.transaction_id)}
            className='w-full text-left px-3 py-2 border-b'
            style={{
                background: isSelected ? '#152035' : 'transparent',
                borderColor: 'rgba(255,255,255,0.05)',
                borderLeft: isSelected
                    ? '3px solid #1A6BFF'
                    : '3px solid transparent',
            }}
        >
            <div className='flex items-center justify-between gap-2'>
                <span className='font-mono text-xs' style={{color: '#8A95A8'}}>
                    {tx.transaction_id}
                </span>
                <span
                    className='text-xs font-bold px-2 py-0.5 rounded'
                    style={{
                        background:
                            RISK_COLORS[tx.display_risk_label] || '#555',
                    }}
                >
                    {tx.display_score}
                </span>
            </div>
            <div className='flex items-center justify-between mt-1 text-xs'>
                <span
                    className='truncate'
                    style={{color: '#fff', maxWidth: 120}}
                >
                    {tx.merchant_name}
                </span>
                <span style={{color: '#8A95A8'}}>
                    ${Number(tx.amount).toFixed(2)}
                </span>
            </div>
        </button>
    );
}

function Histogram({scores, cutoff, onCutoffChange}) {
    const bins = useMemo(() => {
        const counts = new Array(10).fill(0);
        for (const s of scores) {
            const idx = Math.min(9, Math.floor((s / 100) * 10));
            counts[idx] += 1;
        }
        const max = Math.max(1, ...counts);
        return counts.map((c, i) => ({
            from: i * 10,
            to: i * 10 + 9,
            count: c,
            heightPct: (c / max) * 100,
        }));
    }, [scores]);

    return (
        <div className='px-3 py-2'>
            <div className='text-xs mb-1' style={{color: '#8A95A8'}}>
                Score distribution (cutoff: {cutoff})
            </div>
            <div className='h-16 flex items-end gap-1 relative'>
                {bins.map((b) => (
                    <div
                        key={b.from}
                        className='flex-1 rounded-t'
                        style={{
                            height: `${b.heightPct}%`,
                            background: 'rgba(124,179,255,0.35)',
                        }}
                        title={`${b.from}-${b.to}: ${b.count}`}
                    />
                ))}
                <div
                    className='absolute top-0 bottom-0 w-0.5'
                    style={{
                        left: `${cutoff}%`,
                        background: '#EAB308',
                    }}
                />
                <input
                    type='range'
                    min={35}
                    max={95}
                    value={cutoff}
                    onChange={(e) => onCutoffChange(Number(e.target.value))}
                    className='absolute inset-0 opacity-0 cursor-ew-resize'
                />
            </div>
        </div>
    );
}

export default function Sidebar({
    searchRef,
    searchValue,
    onSearchChange,
    riskFilter,
    onRiskFilterChange,
    channel,
    onChannelChange,
    sort,
    onSortChange,
    cutoff,
    baseCutoff,
    onCutoffChange,
    activeQueue,
    deprioritisedQueue,
    selectedId,
    onSelect,
}) {
    const allScores = [...activeQueue, ...deprioritisedQueue].map(
        (t) => t.display_score,
    );

    const toggleRisk = (label) => {
        const next = riskFilter.includes(label)
            ? riskFilter.filter((x) => x !== label)
            : [...riskFilter, label];
        onRiskFilterChange(next);
    };

    return (
        <aside
            className='w-80 shrink-0 flex flex-col'
            style={{
                background: '#121D30',
                borderRight: '1px solid rgba(255,255,255,0.1)',
            }}
        >
            <div
                className='p-3 border-b'
                style={{borderColor: 'rgba(255,255,255,0.08)'}}
            >
                <input
                    ref={searchRef}
                    value={searchValue}
                    onChange={(e) => onSearchChange(e.target.value)}
                    placeholder='Search tx, merchant, card, device, ip, reasons...'
                    className='w-full rounded px-3 py-2 text-sm'
                    style={{
                        background: '#0B1221',
                        color: '#fff',
                        border: '1px solid rgba(255,255,255,0.12)',
                    }}
                />

                <div className='mt-2 flex gap-1 flex-wrap'>
                    {['critical', 'high', 'review', 'low'].map((r) => (
                        <button
                            key={r}
                            onClick={() => toggleRisk(r)}
                            className='px-2 py-0.5 text-xs rounded capitalize'
                            style={{
                                background: riskFilter.includes(r)
                                    ? '#1A6BFF'
                                    : 'rgba(255,255,255,0.06)',
                                color: riskFilter.includes(r)
                                    ? '#fff'
                                    : '#8A95A8',
                            }}
                        >
                            {r}
                        </button>
                    ))}
                </div>

                <div className='mt-2 grid grid-cols-2 gap-2'>
                    <select
                        value={channel}
                        onChange={(e) => onChannelChange(e.target.value)}
                        className='rounded px-2 py-1 text-xs'
                        style={{background: '#0B1221', color: '#C8D0DE'}}
                    >
                        <option value='all'>all channels</option>
                        <option value='online'>online</option>
                        <option value='in_person'>in_person</option>
                        <option value='atm'>atm</option>
                    </select>
                    <select
                        value={sort}
                        onChange={(e) => onSortChange(e.target.value)}
                        className='rounded px-2 py-1 text-xs'
                        style={{background: '#0B1221', color: '#C8D0DE'}}
                    >
                        <option value='score_desc'>score desc</option>
                        <option value='score_asc'>score asc</option>
                        <option value='amount_desc'>amount desc</option>
                        <option value='ts_desc'>time desc</option>
                        <option value='ts_asc'>time asc</option>
                    </select>
                </div>

                <div className='text-xs mt-2' style={{color: '#8A95A8'}}>
                    Base cutoff {baseCutoff} {'->'} active cutoff {cutoff}
                </div>
            </div>

            <Histogram
                scores={allScores}
                cutoff={cutoff}
                onCutoffChange={onCutoffChange}
            />

            <div className='text-xs px-3 py-1' style={{color: '#8A95A8'}}>
                Active ({activeQueue.length})
            </div>
            <div className='flex-1 overflow-y-auto'>
                {activeQueue.map((tx) => (
                    <QueueRow
                        key={tx.transaction_id}
                        tx={tx}
                        selectedId={selectedId}
                        onSelect={onSelect}
                    />
                ))}

                {deprioritisedQueue.length > 0 && (
                    <>
                        <div
                            className='text-xs px-3 py-2'
                            style={{color: '#8A95A8'}}
                        >
                            Deprioritised ({deprioritisedQueue.length})
                        </div>
                        {deprioritisedQueue.map((tx) => (
                            <QueueRow
                                key={tx.transaction_id}
                                tx={tx}
                                selectedId={selectedId}
                                onSelect={onSelect}
                            />
                        ))}
                    </>
                )}
            </div>
        </aside>
    );
}

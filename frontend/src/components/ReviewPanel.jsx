import React, {useMemo, useState} from 'react';

const TABS = ['Card', 'Device', 'IP', 'Merchant', 'Timeline'];
const RISK_COLORS = {
    critical: '#EF4444',
    high: '#F97316',
    review: '#EAB308',
    low: '#22C55E',
};

function ContextTable({rows, columns}) {
    if (!rows || rows.length === 0) {
        return (
            <div className='text-xs p-3' style={{color: '#8A95A8'}}>
                No rows
            </div>
        );
    }
    return (
        <div className='overflow-x-auto'>
            <table className='w-full text-xs'>
                <thead>
                    <tr style={{background: '#152035'}}>
                        {columns.map((c) => (
                            <th
                                key={c.key}
                                className='px-2 py-1.5 text-left'
                                style={{color: '#8A95A8', fontWeight: 500}}
                            >
                                {c.label}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r, idx) => (
                        <tr
                            key={r.transaction_id || idx}
                            style={{
                                borderTop: '1px solid rgba(255,255,255,0.06)',
                                background: r.is_current
                                    ? 'rgba(26,107,255,0.15)'
                                    : 'transparent',
                            }}
                        >
                            {columns.map((c) => (
                                <td
                                    key={c.key}
                                    className='px-2 py-1.5'
                                    style={{color: '#C8D0DE'}}
                                >
                                    {String(r[c.key] ?? '')}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Badge({label, value}) {
    return (
        <div
            className='text-xs px-2 py-1 rounded'
            style={{background: 'rgba(255,255,255,0.06)'}}
        >
            <span style={{color: '#8A95A8'}}>{label}: </span>
            <span style={{color: '#fff'}}>{value}</span>
        </div>
    );
}

export default function ReviewPanel({
    transaction,
    activeTabIndex,
    onTabChange,
    cardTimelineIndex,
    setCardTimelineIndex,
    onApprove,
    onDismiss,
    onEscalate,
    onUndo,
    canUndo,
    toast,
}) {
    const [cardContextExpanded, setCardContextExpanded] = useState(
        () => sessionStorage.getItem('fh.cardContextExpanded') === 'true',
    );

    const setExpanded = (next) => {
        setCardContextExpanded(next);
        sessionStorage.setItem('fh.cardContextExpanded', String(next));
    };

    if (!transaction) {
        return (
            <main
                className='flex-1 flex items-center justify-center'
                style={{background: '#0B1221'}}
            >
                <div style={{color: '#8A95A8'}}>
                    Select a transaction to review
                </div>
            </main>
        );
    }

    const ctx = transaction.supporting_evidence?.context || {};
    const cardCtx = ctx.card || {before: [], after: []};
    const deviceCtx = ctx.device || {before: [], after: []};
    const ipCtx = ctx.ip || {before: [], after: [], unique_devices: 0};
    const merchantCtx = ctx.merchant || {
        before: [],
        after: [],
        median_amount: 0,
        p90_amount: 0,
    };
    const timelineCtx = ctx.timeline || {
        summary: {cards: 0, devices: 0, ips: 0},
        rows: [],
    };

    const timelineTiles = useMemo(() => {
        const rows = cardCtx.before.concat(cardCtx.after);
        return rows.slice(0, 12);
    }, [cardCtx]);

    const selectedTile = timelineTiles[cardTimelineIndex] || null;

    return (
        <main
            className='flex-1 flex flex-col overflow-hidden'
            style={{background: '#0B1221', position: 'relative'}}
        >
            {toast && (
                <div
                    className='fixed top-4 right-4 z-50 rounded px-3 py-2 text-xs whitespace-pre-line'
                    style={{background: '#1A6BFF', color: '#fff'}}
                >
                    {toast}
                </div>
            )}

            <div className='px-6 py-5 overflow-y-auto flex-1'>
                <div className='flex items-start justify-between'>
                    <div>
                        <div className='text-4xl font-bold text-white'>
                            ${Number(transaction.amount).toFixed(2)}
                        </div>
                        <div
                            className='text-xs mt-1 font-mono'
                            style={{color: '#8A95A8'}}
                        >
                            {transaction.transaction_id}
                        </div>
                    </div>
                    <div className='text-right'>
                        <div
                            className='uppercase text-xs px-2 py-1 rounded inline-block'
                            style={{
                                background:
                                    RISK_COLORS[transaction.risk_label] ||
                                    '#555',
                            }}
                        >
                            {transaction.risk_label}
                        </div>
                        <div
                            className='text-sm mt-1'
                            style={{color: '#C8D0DE'}}
                        >
                            Score {transaction.fraud_score}
                        </div>
                    </div>
                </div>

                <div className='mt-3 flex flex-wrap gap-2'>
                    <Badge label='Card' value={transaction.card_id} />
                    <Badge label='Channel' value={transaction.channel} />
                    <Badge label='Merchant' value={transaction.merchant_name} />
                    <Badge
                        label='Category'
                        value={transaction.merchant_category}
                    />
                    <Badge
                        label='Country'
                        value={`${transaction.cardholder_country} -> ${transaction.merchant_country}`}
                    />
                    <Badge
                        label='Timestamp'
                        value={new Date(transaction.timestamp).toLocaleString()}
                    />
                </div>

                <div className='mt-4'>
                    <div className='text-xs mb-1' style={{color: '#8A95A8'}}>
                        Signals fired
                    </div>
                    <div className='space-y-1'>
                        {(transaction.human_readable_reasons || []).map(
                            (r, i) => (
                                <div
                                    key={i}
                                    className='text-xs px-3 py-1.5 rounded'
                                    style={{
                                        background: 'rgba(255,255,255,0.06)',
                                        color: '#C8D0DE',
                                    }}
                                >
                                    {r}
                                </div>
                            ),
                        )}
                    </div>
                </div>

                <div className='mt-5'>
                    <div className='flex items-center gap-2'>
                        {TABS.map((tab, idx) => (
                            <button
                                key={tab}
                                onClick={() => onTabChange(idx)}
                                className='px-3 py-1.5 text-xs rounded'
                                style={{
                                    background:
                                        activeTabIndex === idx
                                            ? '#1A6BFF'
                                            : 'rgba(255,255,255,0.06)',
                                    color:
                                        activeTabIndex === idx
                                            ? '#fff'
                                            : '#8A95A8',
                                }}
                            >
                                {idx + 1}. {tab}
                            </button>
                        ))}
                    </div>

                    <div
                        className='mt-3 rounded'
                        style={{border: '1px solid rgba(255,255,255,0.1)'}}
                    >
                        {activeTabIndex === 0 && (
                            <>
                                <div
                                    className='text-xs p-2'
                                    style={{color: '#8A95A8'}}
                                >
                                    Recent card timeline (other transactions)
                                </div>
                                <ContextTable
                                    rows={cardCtx.before.concat(cardCtx.after)}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'dT(min)',
                                        },
                                        {key: 'transaction_id', label: 'tx_id'},
                                        {
                                            key: 'merchant_name',
                                            label: 'merchant',
                                        },
                                        {key: 'amount', label: 'amount'},
                                        {key: 'is_flagged', label: 'flagged'},
                                    ]}
                                />
                                {timelineTiles.length > 0 && (
                                    <div
                                        className='p-2 text-xs'
                                        style={{color: '#8A95A8'}}
                                    >
                                        Timeline tiles (use left/right):
                                        <div className='mt-1 flex gap-1 overflow-x-auto'>
                                            {timelineTiles.map((t, i) => (
                                                <button
                                                    key={`${t.transaction_id}-${i}`}
                                                    onClick={() =>
                                                        setCardTimelineIndex(i)
                                                    }
                                                    className='px-2 py-1 rounded text-xs whitespace-nowrap'
                                                    style={{
                                                        background:
                                                            i ===
                                                            cardTimelineIndex
                                                                ? '#1A6BFF'
                                                                : 'rgba(255,255,255,0.08)',
                                                        color:
                                                            i ===
                                                            cardTimelineIndex
                                                                ? '#fff'
                                                                : '#C8D0DE',
                                                    }}
                                                >
                                                    {t.transaction_id}
                                                </button>
                                            ))}
                                        </div>
                                        {selectedTile && (
                                            <div
                                                className='mt-2'
                                                style={{color: '#C8D0DE'}}
                                            >
                                                {selectedTile.transaction_id} at{' '}
                                                {selectedTile.delta_minutes}m: $
                                                {selectedTile.amount}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </>
                        )}

                        {activeTabIndex === 1 && (
                            <ContextTable
                                rows={deviceCtx.before.concat(deviceCtx.after)}
                                columns={[
                                    {key: 'delta_minutes', label: 'dT(min)'},
                                    {key: 'card_id', label: 'card'},
                                    {key: 'amount', label: 'amount'},
                                    {key: 'merchant_name', label: 'merchant'},
                                    {key: 'is_flagged', label: 'flagged'},
                                ]}
                            />
                        )}

                        {activeTabIndex === 2 && (
                            <>
                                <div
                                    className='p-2 text-xs'
                                    style={{color: '#C8D0DE'}}
                                >
                                    Unique devices from this IP:{' '}
                                    {ipCtx.unique_devices ?? 0}
                                    {(ipCtx.unique_devices ?? 0) <= 2 && (
                                        <span style={{color: '#EAB308'}}>
                                            {' '}
                                            - Low device diversity
                                        </span>
                                    )}
                                </div>
                                <ContextTable
                                    rows={ipCtx.before.concat(ipCtx.after)}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'dT(min)',
                                        },
                                        {key: 'card_id', label: 'card'},
                                        {key: 'amount', label: 'amount'},
                                        {
                                            key: 'merchant_name',
                                            label: 'merchant',
                                        },
                                        {key: 'is_flagged', label: 'flagged'},
                                    ]}
                                />
                            </>
                        )}

                        {activeTabIndex === 3 && (
                            <>
                                <div
                                    className='p-2 text-xs'
                                    style={{color: '#C8D0DE'}}
                                >
                                    Merchant median $
                                    {merchantCtx.median_amount ?? 0} | p90 $
                                    {merchantCtx.p90_amount ?? 0} | this tx is{' '}
                                    {merchantCtx.current_multiple_vs_median ??
                                        0}
                                    x median
                                </div>
                                <ContextTable
                                    rows={merchantCtx.before.concat(
                                        merchantCtx.after,
                                    )}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'dT(min)',
                                        },
                                        {key: 'card_id', label: 'card'},
                                        {key: 'amount', label: 'amount'},
                                        {key: 'channel', label: 'channel'},
                                        {key: 'is_flagged', label: 'flagged'},
                                    ]}
                                />
                            </>
                        )}

                        {activeTabIndex === 4 && (
                            <>
                                <div
                                    className='p-2 text-xs'
                                    style={{color: '#C8D0DE'}}
                                >
                                    In +/-30min window:{' '}
                                    {timelineCtx.summary?.cards ?? 0} cards,{' '}
                                    {timelineCtx.summary?.devices ?? 0} devices,{' '}
                                    {timelineCtx.summary?.ips ?? 0} IPs.
                                    {(timelineCtx.summary?.devices ?? 0) ===
                                        1 &&
                                        (timelineCtx.summary?.cards ?? 0) >
                                            3 && (
                                            <span style={{color: '#EF4444'}}>
                                                {' '}
                                                Single device, multiple cards -
                                                coordinated activity.
                                            </span>
                                        )}
                                </div>
                                <ContextTable
                                    rows={timelineCtx.rows || []}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'dT(min)',
                                        },
                                        {key: 'card_id', label: 'card'},
                                        {key: 'device_id', label: 'device'},
                                        {key: 'ip_address', label: 'ip'},
                                        {
                                            key: 'merchant_name',
                                            label: 'merchant',
                                        },
                                        {key: 'amount', label: 'amount'},
                                        {key: 'is_flagged', label: 'flagged'},
                                    ]}
                                />
                            </>
                        )}
                    </div>
                </div>

                <div
                    className='mt-4 rounded p-3'
                    style={{
                        background: '#121D30',
                        border: '1px solid rgba(255,255,255,0.1)',
                    }}
                >
                    <button
                        onClick={() => setExpanded(!cardContextExpanded)}
                        className='text-xs'
                        style={{color: '#8A95A8'}}
                    >
                        {cardContextExpanded ? 'Hide' : 'Show'} card context
                    </button>
                    {cardContextExpanded && (
                        <div
                            className='mt-2 text-xs'
                            style={{color: '#C8D0DE'}}
                        >
                            {transaction.card_id} | median spend $
                            {transaction.supporting_evidence
                                ?.card_median_amount ?? 0}{' '}
                            | prior countries{' '}
                            {(
                                transaction.supporting_evidence
                                    ?.card_merchant_country_history || []
                            ).join(', ') || 'n/a'}
                        </div>
                    )}
                </div>
            </div>

            <div
                className='px-6 py-3 flex items-center gap-3'
                style={{
                    background: '#121D30',
                    borderTop: '1px solid rgba(255,255,255,0.1)',
                }}
            >
                <button
                    onClick={onUndo}
                    disabled={!canUndo}
                    className='text-xs'
                    style={{
                        color: canUndo ? '#8A95A8' : 'rgba(255,255,255,0.2)',
                    }}
                >
                    [Z] Undo
                </button>
                <div className='flex-1' />
                <button
                    onClick={onEscalate}
                    className='px-4 py-2 text-sm rounded'
                    style={{border: '1px solid #EF4444', color: '#EF4444'}}
                >
                    [E] Escalate
                </button>
                <button
                    onClick={onApprove}
                    className='px-4 py-2 text-sm rounded'
                    style={{background: '#22C55E', color: '#0B1221'}}
                >
                    [A] Approve
                </button>
                <button
                    onClick={onDismiss}
                    className='px-4 py-2 text-sm rounded'
                    style={{background: '#6B7280', color: '#fff'}}
                >
                    [D] Dismiss
                </button>
            </div>
        </main>
    );
}

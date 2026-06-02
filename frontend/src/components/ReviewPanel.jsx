import React, {useState} from 'react';
import {formatDate} from '../utils/dateUtils';

/**
 * Converts a raw delta_minutes number to plain English.
 * Examples: -9056 → "6d 6h 56m before"  |  5850 → "4d 1h 30m after"
 */
function formatDeltaMinutes(mins) {
    if (mins === null || mins === undefined) return '—';
    const absM = Math.abs(mins);
    const days = Math.floor(absM / 1440);
    const hrs = Math.floor((absM % 1440) / 60);
    const m = Math.round(absM % 60);
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hrs > 0) parts.push(`${hrs}h`);
    if (m > 0 || parts.length === 0) parts.push(`${m}m`);
    if (mins === 0) return 'same time';
    return `${parts.join(' ')} ${mins < 0 ? 'before' : 'after'}`;
}

/**
 * Tab names for the evidence section.
 * Each tab shows a different angle of evidence about this transaction.
 */
const TABS = [
    'Card History', // other recent transactions on the same card
    'Device History', // other transactions from the same device
    'IP Address History', // other transactions from the same IP address
    'Store History', // other transactions at this same merchant
    'Activity Timeline', // all activity across cards/devices/IPs in ±30 min
];

/**
 * Color for each risk level:
 * 🔴 Critical  = #EF4444  (score 75–100, act immediately)
 * 🟠 High      = #F97316  (score 55–74, act soon)
 * 🟡 Review    = #EAB308  (score 34–54, use judgment)
 * 🟢 Low       = #22C55E  (score <34, probably safe)
 */
const RISK_COLORS = {
    critical: '#EF4444',
    high: '#F97316',
    review: '#EAB308',
    low: '#22C55E',
};

const RISK_READABLE = {
    critical: '🔴 CRITICAL RISK',
    high: '🟠 HIGH RISK',
    review: '🟡 NEEDS REVIEW',
    low: '🟢 LOW RISK',
};

/**
 * A comparison table used in the evidence tabs.
 * Rows highlighted in blue = the current transaction being reviewed.
 */
function ContextTable({rows, columns}) {
    if (!rows || rows.length === 0) {
        return (
            <div className='text-xs p-3 italic' style={{color: '#64748B'}}>
                No comparison data available for this transaction.
            </div>
        );
    }
    return (
        <div className='overflow-x-auto'>
            <table className='w-full text-xs'>
                <thead>
                    <tr style={{background: '#F1F5F9'}}>
                        {columns.map((c) => (
                            <th
                                key={c.key}
                                className='px-2 py-2 text-left'
                                style={{color: '#475569', fontWeight: 600}}
                                title={c.tooltip}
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
                                borderTop: '1px solid #E2E8F0',
                                background: r.is_current
                                    ? '#DBEAFE' // light blue = THIS transaction
                                    : idx % 2 === 0
                                      ? '#FFFFFF'
                                      : '#FAFAFA',
                            }}
                            title={
                                r.is_current
                                    ? 'This is the current transaction you are reviewing (highlighted in blue)'
                                    : ''
                            }
                        >
                            {columns.map((c) => (
                                <td
                                    key={c.key}
                                    className='px-2 py-1.5'
                                    style={{color: '#334155'}}
                                >
                                    {c.render
                                        ? c.render(r[c.key], r)
                                        : String(r[c.key] ?? '')}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/**
 * A small labeled badge for transaction metadata.
 * labelFull = long plain-English description shown as tooltip on hover.
 */
function Badge({label, labelFull, value}) {
    return (
        <div
            className='text-xs px-2 py-1.5 rounded'
            style={{background: '#F1F5F9', border: '1px solid #E2E8F0'}}
            title={labelFull || label}
        >
            <div
                style={{
                    color: '#64748B',
                    fontSize: 10,
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                }}
            >
                {label}
            </div>
            <div style={{color: '#0F172A', fontWeight: 500, marginTop: 2}}>
                {value}
            </div>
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
    timezone,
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
                style={{background: '#F8FAFC'}}
            >
                <div className='text-center' style={{color: '#64748B'}}>
                    <div className='text-4xl mb-3'>👈</div>
                    <div
                        className='font-semibold text-base mb-1'
                        style={{color: '#334155'}}
                    >
                        Select a transaction to review
                    </div>
                    <div className='text-xs'>
                        Click any row in the left panel to see its full details
                        here.
                    </div>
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

    const timelineTiles = cardCtx.before.concat(cardCtx.after).slice(0, 12);

    const selectedTile = timelineTiles[cardTimelineIndex] || null;

    return (
        <main
            className='flex-1 flex flex-col overflow-hidden'
            style={{background: '#F8FAFC', position: 'relative'}}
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
                        <div
                            className='text-4xl font-bold'
                            style={{color: '#0F172A'}}
                        >
                            ${Number(transaction.amount).toFixed(2)}
                        </div>
                        <div
                            className='text-xs mt-1 font-mono'
                            style={{color: '#64748B'}}
                            title='Unique identifier for this specific transaction'
                        >
                            Transaction ID: {transaction.transaction_id}
                        </div>
                    </div>
                    <div className='text-right'>
                        <div
                            className='text-sm font-bold px-3 py-1.5 rounded inline-block'
                            style={{
                                background:
                                    RISK_COLORS[transaction.risk_label] ||
                                    '#555',
                                color: '#fff',
                            }}
                            title='Risk level assigned by the fraud detection model'
                        >
                            {RISK_READABLE[transaction.risk_label] ||
                                transaction.risk_label?.toUpperCase()}
                        </div>
                        <div
                            className='text-sm mt-1 font-semibold'
                            style={{color: '#334155'}}
                            title='Fraud risk score from 0 (safe) to 100 (highly suspicious)'
                        >
                            Risk Score: {transaction.fraud_score} / 100
                        </div>
                    </div>
                </div>

                <div className='mt-3 flex flex-wrap gap-2'>
                    <Badge
                        label='Card Used'
                        labelFull='The credit/debit card ID used in this transaction'
                        value={transaction.card_id}
                    />
                    <Badge
                        label='Payment Method'
                        labelFull='How the payment was made: Online (internet), In-Person (physical store), or ATM'
                        value={
                            transaction.channel === 'in_person'
                                ? 'In-Person (card swipe)'
                                : transaction.channel === 'online'
                                  ? 'Online (internet)'
                                  : transaction.channel === 'atm'
                                    ? 'ATM Withdrawal'
                                    : transaction.channel
                        }
                    />
                    <Badge
                        label='Store / Merchant'
                        labelFull='The store or business where this transaction occurred'
                        value={transaction.merchant_name}
                    />
                    <Badge
                        label='Business Type'
                        labelFull='The industry or category of this merchant (e.g. online_retail, grocery, gas_station)'
                        value={transaction.merchant_category}
                    />
                    <Badge
                        label='Location'
                        labelFull="Cardholder's home country → Merchant's country. A mismatch can be a fraud signal."
                        value={`${transaction.cardholder_country} → ${transaction.merchant_country}`}
                    />
                    <Badge
                        label='Date & Time'
                        labelFull={`When this transaction happened. Online = shown in your local timezone. In-person/ATM = shown in UTC (universal time).`}
                        value={formatDate(
                            transaction.timestamp,
                            timezone,
                            transaction.channel,
                        )}
                    />
                </div>

                {/* IP Intelligence Context — informational only, does NOT affect score */}
                {transaction.channel === 'online' && transaction.ip_context && (
                    <div
                        className='mt-4 rounded p-3'
                        style={{
                            background: '#F0F9FF',
                            border: '1px solid #BAE6FD',
                        }}
                    >
                        <div className='flex items-center justify-between mb-2'>
                            <div
                                className='text-xs font-semibold'
                                style={{color: '#0C4A6E'}}
                            >
                                🌐 IP Intelligence (Context Only — Does Not Affect Score)
                            </div>
                            {transaction.ip_context.ip_risk_type && (
                                <span
                                    className='text-xs px-2 py-0.5 rounded font-semibold'
                                    style={{
                                        background:
                                            transaction.ip_context.ip_risk_type === 'vpn/proxy'
                                                ? '#FEF3C7'
                                                : transaction.ip_context.ip_risk_type === 'datacenter'
                                                  ? '#FEE2E2'
                                                  : transaction.ip_context.ip_risk_type === 'mobile'
                                                    ? '#E0E7FF'
                                                    : '#DCFCE7',
                                        color:
                                            transaction.ip_context.ip_risk_type === 'vpn/proxy'
                                                ? '#92400E'
                                                : transaction.ip_context.ip_risk_type === 'datacenter'
                                                  ? '#991B1B'
                                                  : transaction.ip_context.ip_risk_type === 'mobile'
                                                    ? '#3730A3'
                                                    : '#166534',
                                        border:
                                            transaction.ip_context.ip_risk_type === 'vpn/proxy'
                                                ? '1px solid #FCD34D'
                                                : transaction.ip_context.ip_risk_type === 'datacenter'
                                                  ? '1px solid #FCA5A5'
                                                  : 'none',
                                    }}
                                >
                                    {transaction.ip_context.ip_risk_type === 'vpn/proxy'
                                        ? '⚠ VPN / Proxy Detected'
                                        : transaction.ip_context.ip_risk_type === 'datacenter'
                                          ? '⚠ Datacenter IP'
                                          : transaction.ip_context.ip_risk_type === 'mobile'
                                            ? '📱 Mobile Network'
                                            : '🏠 Residential IP'}
                                </span>
                            )}
                        </div>

                        <div className='grid grid-cols-2 gap-x-4 gap-y-1 text-xs'>
                            <div>
                                <span style={{color: '#64748B'}}>IP Address:</span>{' '}
                                <span style={{color: '#0F172A', fontFamily: 'monospace'}}>
                                    {transaction.ip_address}
                                </span>
                            </div>
                            <div>
                                <span style={{color: '#64748B'}}>ISP:</span>{' '}
                                <span style={{color: '#0F172A'}}>
                                    {transaction.ip_context.isp || 'Unknown'}
                                </span>
                            </div>
                            <div>
                                <span style={{color: '#64748B'}}>IP Location:</span>{' '}
                                <span style={{color: '#0F172A'}}>
                                    {[transaction.ip_context.city, transaction.ip_context.regionName, transaction.ip_context.country]
                                        .filter(Boolean)
                                        .join(', ')}
                                </span>
                            </div>
                            <div>
                                <span style={{color: '#64748B'}}>Organization:</span>{' '}
                                <span style={{color: '#0F172A'}}>
                                    {transaction.ip_context.org || 'Unknown'}
                                </span>
                            </div>
                        </div>

                        {/* IP vs Cardholder country comparison */}
                        {transaction.ip_context.geo_mismatch && (
                            <div
                                className='mt-2 text-xs rounded px-2 py-1.5'
                                style={{
                                    background: '#FEF3C7',
                                    border: '1px solid #FCD34D',
                                    color: '#92400E',
                                }}
                            >
                                ⚠ <strong>IP country mismatch:</strong> Connection is from{' '}
                                <strong>{transaction.ip_context.country} ({transaction.ip_context.countryCode})</strong>
                                {' '}but cardholder is registered in{' '}
                                <strong>{transaction.cardholder_country}</strong>.
                                {' '}This could indicate the user is traveling, using a VPN, or the card is compromised.
                                Evaluate against this card's normal behavior.
                            </div>
                        )}

                        {/* VPN/Datacenter specific warnings */}
                        {transaction.ip_context.ip_risk_type === 'vpn/proxy' && (
                            <div
                                className='mt-2 text-xs rounded px-2 py-1.5'
                                style={{
                                    background: '#FEF3C7',
                                    border: '1px solid #FCD34D',
                                    color: '#92400E',
                                }}
                            >
                                ⚠ <strong>VPN/Proxy detected.</strong> Both legitimate
                                privacy-conscious users and fraudsters use VPNs. Look at
                                this card's other behavioral signals to decide.
                                {transaction.card_ip_profile?.typically_uses_vpn
                                    ? ' This card has historically used VPNs — less concerning.'
                                    : transaction.card_ip_profile?.vpn_count > 0
                                      ? ` This card has used VPNs ${transaction.card_ip_profile.vpn_count} time(s) before.`
                                      : ' This card has NEVER used a VPN before — higher concern.'}
                            </div>
                        )}

                        {transaction.ip_context.ip_risk_type === 'datacenter' && (
                            <div
                                className='mt-2 text-xs rounded px-2 py-1.5'
                                style={{
                                    background: '#FEE2E2',
                                    border: '1px solid #FCA5A5',
                                    color: '#991B1B',
                                }}
                            >
                                ⚠ <strong>Datacenter/hosting IP detected.</strong> Normal
                                consumers don't transact from cloud servers. This IP belongs
                                to <strong>{transaction.ip_context.isp}</strong>. Scrutinize
                                this transaction carefully.
                            </div>
                        )}
                    </div>
                )}

                <div className='mt-4'>
                    <div
                        className='text-xs font-semibold mb-1'
                        style={{color: '#0F172A'}}
                    >
                        🚨 Why This Was Flagged (Fraud Signals)
                    </div>
                    <div className='text-xs mb-2' style={{color: '#64748B'}}>
                        Each signal below is a specific reason the system found
                        suspicious. More signals = stronger case for fraud.
                    </div>
                    <div className='space-y-1'>
                        {(transaction.human_readable_reasons || []).map(
                            (r, i) => (
                                <div
                                    key={i}
                                    className='text-xs px-3 py-1.5 rounded'
                                    style={{
                                        background: '#EEF2FF',
                                        color: '#334155',
                                    }}
                                >
                                    {r}
                                </div>
                            ),
                        )}
                    </div>
                </div>

                <div className='mt-5'>
                    <div
                        className='text-xs font-semibold mb-2'
                        style={{color: '#0F172A'}}
                    >
                        📂 Evidence Tabs — Click to investigate each angle
                    </div>
                    <div className='text-xs mb-2' style={{color: '#64748B'}}>
                        Each tab shows other transactions that share something
                        with this one (same card, same device, same IP, etc.).
                        This helps you spot patterns.
                    </div>
                    <div className='flex items-center gap-1 flex-wrap'>
                        {TABS.map((tab, idx) => (
                            <button
                                key={tab}
                                onClick={() => onTabChange(idx)}
                                className='px-3 py-1.5 text-xs rounded font-medium'
                                style={{
                                    background:
                                        activeTabIndex === idx
                                            ? '#1A6BFF'
                                            : '#F1F5F9',
                                    color:
                                        activeTabIndex === idx
                                            ? '#fff'
                                            : '#475569',
                                    border:
                                        activeTabIndex === idx
                                            ? 'none'
                                            : '1px solid #E2E8F0',
                                }}
                                title={`Press key ${idx + 1} to jump to this tab`}
                            >
                                {idx + 1}. {tab}
                            </button>
                        ))}
                    </div>

                    <div
                        className='mt-3 rounded'
                        style={{
                            border: '1px solid #E2E8F0',
                            background: '#FFFFFF',
                        }}
                    >
                        {activeTabIndex === 0 && (
                            <>
                                <div
                                    className='text-xs p-3'
                                    style={{
                                        color: '#475569',
                                        borderBottom: '1px solid #E2E8F0',
                                    }}
                                >
                                    <strong>
                                        Same Card — Recent Transactions
                                    </strong>
                                    <br />
                                    Other transactions made with card{' '}
                                    <code>{transaction.card_id}</code> around
                                    the same time. Blue row = the transaction
                                    you are currently reviewing. A high number
                                    of transactions in a short window can
                                    indicate card testing or takeover.
                                </div>
                                <ContextTable
                                    rows={cardCtx.before.concat(cardCtx.after)}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'When (vs this transaction)',
                                            tooltip:
                                                'How long before or after the current transaction this happened',
                                            render: (v) =>
                                                formatDeltaMinutes(v),
                                        },
                                        {
                                            key: 'transaction_id',
                                            label: 'Transaction ID',
                                        },
                                        {
                                            key: 'merchant_name',
                                            label: 'Store',
                                        },
                                        {key: 'amount', label: 'Amount ($)'},
                                        {
                                            key: 'is_flagged',
                                            label: 'Also Flagged?',
                                            tooltip:
                                                'Was this other transaction also flagged as suspicious?',
                                        },
                                    ]}
                                />
                                {timelineTiles.length > 0 && (
                                    <div
                                        className='p-3 text-xs border-t'
                                        style={{
                                            color: '#64748B',
                                            borderColor: '#E2E8F0',
                                        }}
                                    >
                                        <strong style={{color: '#0F172A'}}>
                                            Other transactions from this card
                                            (click one or press ← →):
                                        </strong>
                                        <div className='mt-2 flex gap-1 overflow-x-auto pb-1'>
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
                                                                : '#E2E8F0',
                                                        color:
                                                            i ===
                                                            cardTimelineIndex
                                                                ? '#fff'
                                                                : '#334155',
                                                    }}
                                                    title={`${t.transaction_id} — $${t.amount} — ${formatDeltaMinutes(t.delta_minutes)}`}
                                                >
                                                    {t.transaction_id}
                                                </button>
                                            ))}
                                        </div>
                                        {selectedTile && (
                                            <div
                                                className='mt-2 rounded p-2'
                                                style={{
                                                    background: '#F8FAFC',
                                                    color: '#334155',
                                                }}
                                            >
                                                <strong>
                                                    {
                                                        selectedTile.transaction_id
                                                    }
                                                </strong>
                                                {' — '}
                                                {formatDeltaMinutes(
                                                    selectedTile.delta_minutes,
                                                )}
                                                {' — '}${selectedTile.amount}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </>
                        )}

                        {activeTabIndex === 1 && (
                            <>
                                <div
                                    className='text-xs p-3'
                                    style={{
                                        color: '#475569',
                                        borderBottom: '1px solid #E2E8F0',
                                    }}
                                >
                                    <strong>
                                        Same Device — Recent Transactions
                                    </strong>
                                    <br />
                                    Other transactions made from the same device
                                    (phone/computer) around the same time.
                                    Multiple different cards from one device is
                                    a strong fraud indicator.
                                </div>
                                <ContextTable
                                    rows={deviceCtx.before.concat(
                                        deviceCtx.after,
                                    )}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'When (vs this transaction)',
                                            render: (v) =>
                                                formatDeltaMinutes(v),
                                        },
                                        {key: 'card_id', label: 'Card ID'},
                                        {key: 'amount', label: 'Amount ($)'},
                                        {key: 'merchant_name', label: 'Store'},
                                        {
                                            key: 'is_flagged',
                                            label: 'Also Flagged?',
                                        },
                                    ]}
                                />
                            </>
                        )}

                        {activeTabIndex === 2 && (
                            <>
                                <div
                                    className='p-3 text-xs'
                                    style={{
                                        color: '#334155',
                                        borderBottom: '1px solid #E2E8F0',
                                    }}
                                >
                                    <strong>
                                        Same IP Address — Recent Transactions
                                    </strong>
                                    <br />
                                    Other transactions made from the same
                                    internet IP address.
                                    <br />
                                    <span style={{fontWeight: 600}}>
                                        Number of different devices seen from
                                        this IP: {ipCtx.unique_devices ?? 0}
                                    </span>
                                    {(ipCtx.unique_devices ?? 0) <= 2 && (
                                        <span
                                            style={{
                                                color: '#EAB308',
                                                fontWeight: 600,
                                            }}
                                        >
                                            {' '}
                                            ⚠ Low device variety — possibly a
                                            single attacker using the same
                                            connection.
                                        </span>
                                    )}
                                    {(ipCtx.unique_devices ?? 0) > 5 && (
                                        <span style={{color: '#64748B'}}>
                                            {' '}
                                            Many different devices (shared
                                            network like a café or office).
                                        </span>
                                    )}
                                </div>
                                <ContextTable
                                    rows={ipCtx.before.concat(ipCtx.after)}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'When (vs this transaction)',
                                            render: (v) =>
                                                formatDeltaMinutes(v),
                                        },
                                        {key: 'card_id', label: 'Card ID'},
                                        {key: 'amount', label: 'Amount ($)'},
                                        {key: 'merchant_name', label: 'Store'},
                                        {
                                            key: 'is_flagged',
                                            label: 'Also Flagged?',
                                        },
                                    ]}
                                />
                            </>
                        )}

                        {activeTabIndex === 3 && (
                            <>
                                <div
                                    className='p-3 text-xs'
                                    style={{
                                        color: '#334155',
                                        borderBottom: '1px solid #E2E8F0',
                                    }}
                                >
                                    <strong>
                                        Same Store — Recent Transactions
                                    </strong>
                                    <br />
                                    Typical amounts at this merchant (based on
                                    historical data): Median (average) ={' '}
                                    <strong>
                                        ${merchantCtx.median_amount ?? 0}
                                    </strong>
                                    , 90th percentile (most expensive 10%) ={' '}
                                    <strong>
                                        ${merchantCtx.p90_amount ?? 0}
                                    </strong>
                                    .
                                    <br />
                                    This transaction is{' '}
                                    <strong
                                        style={{
                                            color:
                                                (merchantCtx.current_multiple_vs_median ??
                                                    0) >= 3
                                                    ? '#EF4444'
                                                    : (merchantCtx.current_multiple_vs_median ??
                                                            0) >= 1.5
                                                      ? '#F97316'
                                                      : '#22C55E',
                                        }}
                                    >
                                        {merchantCtx.current_multiple_vs_median ??
                                            0}
                                        × the median amount
                                    </strong>
                                    {(merchantCtx.current_multiple_vs_median ??
                                        0) >= 3 && (
                                        <span style={{color: '#EF4444'}}>
                                            {' '}
                                            — unusually large.
                                        </span>
                                    )}
                                </div>
                                <ContextTable
                                    rows={merchantCtx.before.concat(
                                        merchantCtx.after,
                                    )}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'When (vs this transaction)',
                                            render: (v) =>
                                                formatDeltaMinutes(v),
                                        },
                                        {key: 'card_id', label: 'Card ID'},
                                        {key: 'amount', label: 'Amount ($)'},
                                        {key: 'channel', label: 'Payment Type'},
                                        {
                                            key: 'is_flagged',
                                            label: 'Also Flagged?',
                                        },
                                    ]}
                                />
                            </>
                        )}

                        {activeTabIndex === 4 && (
                            <>
                                <div
                                    className='p-3 text-xs'
                                    style={{
                                        color: '#334155',
                                        borderBottom: '1px solid #E2E8F0',
                                    }}
                                >
                                    <strong>
                                        Overall Activity in the ±30 Minute
                                        Window
                                    </strong>
                                    <br />
                                    Within 30 minutes of this transaction:{' '}
                                    <strong>
                                        {timelineCtx.summary?.cards ?? 0}{' '}
                                        different card(s)
                                    </strong>
                                    ,{' '}
                                    <strong>
                                        {timelineCtx.summary?.devices ?? 0}{' '}
                                        different device(s)
                                    </strong>
                                    ,{' '}
                                    <strong>
                                        {timelineCtx.summary?.ips ?? 0}{' '}
                                        different IP address(es)
                                    </strong>
                                    .
                                    {(timelineCtx.summary?.devices ?? 0) ===
                                        1 &&
                                        (timelineCtx.summary?.cards ?? 0) >
                                            3 && (
                                            <span
                                                style={{
                                                    color: '#EF4444',
                                                    fontWeight: 600,
                                                }}
                                            >
                                                {' '}
                                                🚨 WARNING: One device used many
                                                cards — strong indicator of
                                                coordinated fraud or card
                                                testing.
                                            </span>
                                        )}
                                </div>
                                <ContextTable
                                    rows={timelineCtx.rows || []}
                                    columns={[
                                        {
                                            key: 'delta_minutes',
                                            label: 'When (vs this transaction)',
                                            render: (v) =>
                                                formatDeltaMinutes(v),
                                        },
                                        {key: 'card_id', label: 'Card ID'},
                                        {key: 'device_id', label: 'Device ID'},
                                        {
                                            key: 'ip_address',
                                            label: 'IP Address',
                                        },
                                        {key: 'merchant_name', label: 'Store'},
                                        {key: 'amount', label: 'Amount ($)'},
                                        {
                                            key: 'is_flagged',
                                            label: 'Also Flagged?',
                                        },
                                    ]}
                                />
                            </>
                        )}
                    </div>
                </div>

                <div
                    className='mt-4 rounded p-3'
                    style={{
                        background: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                    }}
                >
                    <button
                        onClick={() => setExpanded(!cardContextExpanded)}
                        className='text-xs font-semibold'
                        style={{color: '#1A6BFF'}}
                        title='See the spending history and countries for this card'
                    >
                        {cardContextExpanded ? '▲ Hide' : '▼ Show'} This Card's
                        Spending History
                    </button>
                    {cardContextExpanded && (
                        <div
                            className='mt-2 text-xs rounded p-2'
                            style={{
                                color: '#334155',
                                background: '#F8FAFC',
                                border: '1px solid #E2E8F0',
                            }}
                        >
                            <strong>Card:</strong> {transaction.card_id}
                            <br />
                            <strong>Typical spending amount (median):</strong> $
                            {transaction.supporting_evidence
                                ?.card_median_amount ?? 0}
                            <br />
                            <strong>
                                Countries this card has been used in (history):
                            </strong>{' '}
                            {(
                                transaction.supporting_evidence
                                    ?.card_merchant_country_history || []
                            ).join(', ') || 'No history available'}
                        </div>
                    )}
                </div>
            </div>

            <div
                className='px-6 py-4 flex items-center gap-3'
                style={{
                    background: '#FFFFFF',
                    borderTop: '2px solid #E2E8F0',
                }}
            >
                <button
                    onClick={onUndo}
                    disabled={!canUndo}
                    className='text-xs px-3 py-1.5 rounded'
                    style={{
                        border: '1px solid #CBD5E1',
                        color: canUndo ? '#475569' : '#CBD5E1',
                        background: canUndo ? '#F8FAFC' : 'transparent',
                        cursor: canUndo ? 'pointer' : 'not-allowed',
                    }}
                    title='Reverse your last decision (keyboard: Z)'
                >
                    ↩ Undo Last Action{' '}
                    <span style={{color: '#94A3B8'}}>(Z)</span>
                </button>
                <div className='flex-1' />
                <div className='text-xs' style={{color: '#94A3B8'}}>
                    What is your decision?
                </div>
                <button
                    onClick={onEscalate}
                    className='px-4 py-2 text-sm rounded font-semibold'
                    style={{
                        border: '2px solid #EF4444',
                        color: '#EF4444',
                        background: '#FFF5F5',
                    }}
                    title='This looks like serious fraud — send to a senior analyst for urgent investigation (keyboard: E)'
                >
                    🚨 Escalate — Urgent{' '}
                    <span style={{fontSize: 11, color: '#F87171'}}>(E)</span>
                </button>
                <button
                    onClick={onApprove}
                    className='px-4 py-2 text-sm rounded font-semibold'
                    style={{background: '#22C55E', color: '#052E16'}}
                    title='This transaction looks legitimate — approve and continue normal processing (keyboard: A)'
                >
                    ✓ Approve — Looks OK{' '}
                    <span style={{fontSize: 11, opacity: 0.7}}>(A)</span>
                </button>
                <button
                    onClick={onDismiss}
                    className='px-4 py-2 text-sm rounded font-semibold'
                    style={{background: '#6B7280', color: '#fff'}}
                    title='This appears to be a false alarm — dismiss and lower its priority (keyboard: D)'
                >
                    ✕ Dismiss — False Alarm{' '}
                    <span style={{fontSize: 11, opacity: 0.7}}>(D)</span>
                </button>
            </div>
        </main>
    );
}

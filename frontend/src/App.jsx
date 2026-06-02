import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
    fetchTransactions,
    fetchStatsWithCutoff,
    fetchAudit,
    postReview,
    postFeedback,
    undoLastReview,
} from './api';
import {useKeyboardNav} from './hooks/useKeyboardNav';
import {useFeedbackLoop} from './hooks/useFeedbackLoop';
import {useTimezone} from './hooks/useTimezone';
import TopBar from './components/TopBar';
import Sidebar from './components/Sidebar';
import ReviewPanel from './components/ReviewPanel';
import AuditLog from './components/AuditLog';

const FLOOR = 34;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const SHORTCUTS = [
    ['J', 'Move to the NEXT transaction in the list (go forward)'],
    ['K', 'Move to the PREVIOUS transaction in the list (go back)'],
    ['A', 'APPROVE — mark this transaction as legitimate (looks normal)'],
    ['D', 'DISMISS — mark this as a false alarm (system was probably wrong)'],
    ['E', 'ESCALATE — send to a senior analyst for urgent review'],
    ['Z', 'UNDO — reverse your very last decision'],
    ['/', 'Jump into the search box so you can type immediately'],
    ['Escape', 'Clear the search text, or close this help guide'],
    [
        '1–5',
        'Switch between evidence tabs: Card History, Device, IP, Store, Timeline',
    ],
    ['← / →', 'Browse other transactions from the same card'],
    ['?', 'Open or close this help guide'],
];

const TERM_DEFINITIONS = [
    [
        'Fraud Score (0–100)',
        'A number the system assigns to every suspicious transaction. Higher = more dangerous. Think of it like a threat level: 100 is the worst, 0 is completely safe. Anything above the threshold appears in your review queue.',
    ],
    [
        'Risk Level (Critical / High / Needs Review / Low)',
        'A color-coded label based on the fraud score. 🔴 Critical = act immediately. 🟠 High = act soon. 🟡 Needs Review = use your judgment. 🟢 Low = probably safe.',
    ],
    [
        'Score Threshold',
        'The minimum score a transaction must have to appear in your Priority Queue. Example: threshold of 35 means only transactions scoring 35 or above are shown. You can adjust this with the slider.',
    ],
    [
        'Base Threshold',
        'The threshold the fraud-detection model recommends based on past data. It is calculated automatically.',
    ],
    [
        'Active Threshold',
        'The threshold you are currently using. It may differ from the base if you have moved the sensitivity sliders in Settings.',
    ],
    [
        'Fraud Signal',
        'A specific reason the system flagged this transaction. Examples: "amount is 5× larger than usual for this card", "card used in two different countries within 10 minutes", "brand-new device never seen before".',
    ],
    [
        'Priority Queue',
        'The list on the left that you should review RIGHT NOW. Every transaction here scores above the threshold.',
    ],
    [
        'Lower Priority Queue',
        'Transactions that scored below the threshold. They may still be fraud but are less urgent. Review these after the priority queue is clear.',
    ],
    [
        'Review History (Audit Log)',
        'A complete record of every Approve / Dismiss / Escalate decision made in this session, with timestamps.',
    ],
    [
        'Approve ✓',
        'You reviewed it and it looks legitimate. The transaction continues normally.',
    ],
    [
        'Dismiss ✕',
        'You think the system made a mistake (false alarm). The transaction is moved to lower priority.',
    ],
    [
        'Escalate 🚨',
        'This looks like serious fraud that needs a senior analyst immediately. It is marked URGENT.',
    ],
];

const FILTER_DEFINITIONS = [
    [
        'Search Box',
        'Type anything to find a specific transaction. Works with: transaction ID (e.g. tx_001002), store name, card number, device ID, IP address, or any fraud reason text.',
    ],
    [
        'Risk Level Buttons',
        'Toggle which severity levels appear in the list. Want only the most dangerous? Click just Critical and High. All four are ON by default.',
    ],
    [
        'Payment Type Filter',
        'Narrows the list to one payment method: All Types, Online (internet purchase), In-Person (card swipe at a store), or ATM.',
    ],
    [
        'Sort Order',
        'Changes how the list is ordered. "Highest Risk First" is recommended — it puts the most dangerous transactions at the top.',
    ],
    [
        'Score Threshold Slider',
        'Drag right → raise the minimum score → see fewer but riskier transactions. Drag left → lower it → see more, including borderline cases.',
    ],
    [
        'False Alarm Cost (in Settings)',
        'How costly it is when a normal transaction gets flagged by mistake. Raising this makes the tool more lenient (fewer reviews).',
    ],
    [
        'Missed Fraud Cost (in Settings)',
        'How costly it is when real fraud slips through undetected. Raising this makes the tool stricter (more reviews).',
    ],
];

const COLOR_LEGEND = [
    [
        '🔴 Critical — Dark Red',
        '#EF4444',
        'Score 80–100. INVESTIGATE IMMEDIATELY. Highest danger.',
    ],
    [
        '🟠 High Risk — Orange',
        '#F97316',
        'Score 60–79. Review SOON. Serious concern.',
    ],
    [
        '🟡 Needs Review — Yellow',
        '#EAB308',
        'Score 40–59. Use your JUDGMENT. Could go either way.',
    ],
    [
        '🟢 Low Risk — Green',
        '#22C55E',
        'Score below 40. Lowest concern, likely normal behavior.',
    ],
    [
        '🔵 Selected / Active — Blue',
        '#1A6BFF',
        'The item you are currently looking at, or a setting that is turned ON.',
    ],
    [
        '⬜ Light Blue Row',
        '#DBEAFE',
        'In comparison tables, the transaction you are currently reviewing is highlighted in light blue so you can find it easily.',
    ],
    [
        '⬜ Gray Text',
        '#64748B',
        'Secondary information — not the main thing to focus on.',
    ],
];

export default function App() {
    const [transactions, setTransactions] = useState([]);
    const [stats, setStats] = useState(null);
    const [audit, setAudit] = useState([]);

    const [selectedId, setSelectedId] = useState(null);
    const [showAudit, setShowAudit] = useState(true);
    const [showHelp, setShowHelp] = useState(false);
    const [toast, setToast] = useState(null);

    const [q, setQ] = useState('');
    const [debouncedQ, setDebouncedQ] = useState('');
    const [riskFilter, setRiskFilter] = useState([
        'critical',
        'high',
        'review',
    ]);
    const [channel, setChannel] = useState('all');
    const [sort, setSort] = useState('score_desc');

    const [baseCutoff, setBaseCutoff] = useState(FLOOR);
    const [fpCost, setFpCost] = useState(5);
    const [fraudCost, setFraudCost] = useState(8);
    const [showTuning, setShowTuning] = useState(false);
    const [cutoffOverride, setCutoffOverride] = useState(null);

    const timezone = useTimezone(); // auto-detected from your IP address

    const [activeTabIndex, setActiveTabIndex] = useState(0);
    const [cardTimelineIndex, setCardTimelineIndex] = useState(0);

    const searchRef = useRef(null);
    const toastTimer = useRef(null);

    const adjustedCutoff = clamp(
        baseCutoff + (fpCost - fraudCost) * 2,
        FLOOR,
        95,
    );
    const effectiveCutoff = cutoffOverride ?? adjustedCutoff;

    const {
        getDisplayScore,
        getDisplayRiskLabel,
        submitAction,
        undoLast,
        canUndo,
    } = useFeedbackLoop(transactions);

    useEffect(() => {
        const id = setTimeout(() => setDebouncedQ(q.trim()), 150);
        return () => clearTimeout(id);
    }, [q]);

    const showToast = useCallback((message) => {
        setToast(message);
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), 3000);
    }, []);

    const loadData = useCallback(async () => {
        const riskLabel = riskFilter.length ? riskFilter.join(',') : null;
        const txs = await fetchTransactions({
            q: debouncedQ || undefined,
            risk_label: riskLabel || undefined,
            channel: channel === 'all' ? undefined : channel,
            is_flagged: true,
            sort,
            cutoff: effectiveCutoff,
        });
        const st = await fetchStatsWithCutoff(effectiveCutoff);
        const aud = await fetchAudit();

        setTransactions(txs);
        setStats(st);
        setAudit(aud);
        setBaseCutoff(st.base_cutoff || FLOOR);

        setSelectedId((prev) => {
            if (prev && txs.find((t) => t.transaction_id === prev)) return prev;
            return txs[0]?.transaction_id || null;
        });
    }, [channel, debouncedQ, effectiveCutoff, riskFilter, sort]);

    useEffect(() => {
        loadData().catch((err) => console.error(err));
    }, [loadData]);

    const queue = useMemo(() => {
        return transactions
            .map((tx) => ({
                ...tx,
                display_score: getDisplayScore(
                    tx.transaction_id,
                    tx.fraud_score,
                ),
                display_risk_label: getDisplayRiskLabel(
                    tx.transaction_id,
                    tx.fraud_score,
                ),
            }))
            .sort((a, b) => b.display_score - a.display_score);
    }, [transactions, getDisplayScore, getDisplayRiskLabel]);

    const activeQueue = queue.filter(
        (tx) => tx.display_score >= effectiveCutoff,
    );
    const deprioritisedQueue = queue.filter(
        (tx) => tx.display_score < effectiveCutoff,
    );

    const txIds = activeQueue.map((tx) => tx.transaction_id);

    const selectedTx =
        queue.find((tx) => tx.transaction_id === selectedId) || null;

    const jumpNext = useCallback(() => {
        if (txIds.length === 0) return;
        const idx = txIds.indexOf(selectedId);
        if (idx < 0) {
            setSelectedId(txIds[0]);
            return;
        }
        setSelectedId(txIds[Math.min(idx + 1, txIds.length - 1)]);
    }, [selectedId, txIds]);

    const jumpPrev = useCallback(() => {
        if (txIds.length === 0) return;
        const idx = txIds.indexOf(selectedId);
        if (idx < 0) {
            setSelectedId(txIds[0]);
            return;
        }
        setSelectedId(txIds[Math.max(idx - 1, 0)]);
    }, [selectedId, txIds]);

    const handleAction = useCallback(
        async (action) => {
            if (!selectedId) return;
            const tx = queue.find((x) => x.transaction_id === selectedId);
            if (!tx) return;

            const local = submitAction(selectedId, action);
            await postReview({txId: selectedId, action});

            if (action === 'dismiss' || action === 'escalate') {
                await postFeedback({txId: selectedId, action});
            }

            if (action === 'dismiss' && local.affected_count > 0) {
                showToast(
                    `Dismissed ${selectedId}\n${local.affected_count} similar transactions deprioritised`,
                );
            } else if (action === 'escalate' && local.affected_count > 0) {
                showToast(
                    `Escalated ${selectedId}\n${local.affected_count} similar transactions prioritised`,
                );
            } else {
                showToast(`${action.toUpperCase()} ${selectedId}`);
            }

            jumpNext();
            const aud = await fetchAudit();
            const st = await fetchStatsWithCutoff(effectiveCutoff);
            setAudit(aud);
            setStats(st);
        },
        [selectedId, queue, submitAction, showToast, jumpNext, effectiveCutoff],
    );

    const handleUndo = useCallback(async () => {
        if (!canUndo) return;
        undoLast();
        await undoLastReview();
        setAudit(await fetchAudit());
        showToast('Undo applied');
    }, [canUndo, undoLast, showToast]);

    useKeyboardNav({
        txIds,
        selectedId,
        onSelect: setSelectedId,
        onApprove: () => handleAction('approve'),
        onDismiss: () => handleAction('dismiss'),
        onEscalate: () => handleAction('escalate'),
        onUndo: handleUndo,
        onHelp: () => setShowHelp((v) => !v),
        onFocusSearch: () => searchRef.current?.focus(),
        onEscape: () => {
            setShowHelp(false);
            if (document.activeElement === searchRef.current) {
                setQ('');
                searchRef.current?.blur();
            }
        },
        onTabJump: (idx) => setActiveTabIndex(clamp(idx, 0, 4)),
        onCardTimelineLeft: () =>
            setCardTimelineIndex((v) => Math.max(0, v - 1)),
        onCardTimelineRight: () => setCardTimelineIndex((v) => v + 1),
    });

    return (
        <div className='flex flex-col h-screen' style={{background: '#F1F5F9'}}>
            <TopBar
                stats={stats}
                showAudit={showAudit}
                onToggleAudit={() => setShowAudit((v) => !v)}
                onToggleHelp={() => setShowHelp((v) => !v)}
            />

            <div className='flex flex-1 overflow-hidden'>
                <Sidebar
                    searchRef={searchRef}
                    searchValue={q}
                    onSearchChange={setQ}
                    riskFilter={riskFilter}
                    onRiskFilterChange={setRiskFilter}
                    channel={channel}
                    onChannelChange={setChannel}
                    sort={sort}
                    onSortChange={setSort}
                    cutoff={effectiveCutoff}
                    baseCutoff={baseCutoff}
                    onCutoffChange={setCutoffOverride}
                    activeQueue={activeQueue}
                    deprioritisedQueue={deprioritisedQueue}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                />

                <ReviewPanel
                    transaction={selectedTx}
                    activeTabIndex={activeTabIndex}
                    onTabChange={setActiveTabIndex}
                    cardTimelineIndex={cardTimelineIndex}
                    setCardTimelineIndex={setCardTimelineIndex}
                    onApprove={() => handleAction('approve')}
                    onDismiss={() => handleAction('dismiss')}
                    onEscalate={() => handleAction('escalate')}
                    onUndo={handleUndo}
                    canUndo={canUndo}
                    toast={toast}
                    timezone={timezone}
                />

                {showAudit && (
                    <AuditLog
                        audit={audit}
                        onUndoLatest={handleUndo}
                        canUndoLatest={canUndo}
                        timezone={timezone}
                    />
                )}
            </div>

            {showHelp && (
                <div
                    className='fixed inset-0 z-50 flex items-center justify-center'
                    style={{background: 'rgba(15,23,42,0.42)'}}
                    onClick={() => setShowHelp(false)}
                >
                    <div
                        className='rounded-xl p-6 max-w-5xl w-full mx-4 max-h-[84vh] overflow-y-auto'
                        style={{
                            background: '#FFFFFF',
                            border: '1px solid #CBD5E1',
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Header */}
                        <div className='flex items-center justify-between mb-4'>
                            <div>
                                <div className='font-bold text-lg' style={{color: '#0F172A'}}>
                                    Quick Start Guide
                                </div>
                                <div className='text-sm' style={{color: '#64748B'}}>
                                    Everything you need to review your first transaction in under 5 minutes.
                                </div>
                            </div>
                            <button
                                onClick={() => setShowHelp(false)}
                                className='px-3 py-1.5 rounded text-xs font-medium'
                                style={{background: '#F1F5F9', color: '#475569', border: '1px solid #E2E8F0'}}
                            >
                                ✕ Close
                            </button>
                        </div>

                        <div className='grid grid-cols-1 lg:grid-cols-3 gap-6'>

                            {/* Column 1 — How to do your job */}
                            <section>
                                <div className='text-sm font-bold mb-3' style={{color: '#0F172A'}}>
                                    📋 Your 4-Step Workflow
                                </div>
                                {[
                                    ['1', '#1A6BFF', 'Pick a transaction', 'Click any item in the left panel. Start from the top — those are the most dangerous (highest risk score).'],
                                    ['2', '#F97316', 'Read why it was flagged', 'The center panel shows the red warning box — "Why This Was Flagged". Each line is a specific reason the system found suspicious.'],
                                    ['3', '#8B5CF6', 'Investigate (optional)', 'Click the tabs below the warning box — Card History, Device History, etc. — to see patterns. Multiple cards from one device? Big red flag.'],
                                    ['4', '#22C55E', 'Make your decision', 'Use the 3 buttons at the bottom: ✓ Approve (looks fine), ✕ Dismiss (false alarm), or 🚨 Escalate (serious fraud, needs a manager).'],
                                ].map(([num, color, title, body]) => (
                                    <div key={num} className='flex gap-3 mb-3'>
                                        <div
                                            className='flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white'
                                            style={{background: color}}
                                        >
                                            {num}
                                        </div>
                                        <div>
                                            <div className='text-xs font-semibold' style={{color: '#0F172A'}}>{title}</div>
                                            <div className='text-xs mt-0.5' style={{color: '#475569'}}>{body}</div>
                                        </div>
                                    </div>
                                ))}

                                <div className='mt-4 rounded p-3 text-xs' style={{background: '#FFF7ED', border: '1px solid #FED7AA', color: '#92400E'}}>
                                    <strong>When in doubt:</strong> If a transaction looks suspicious but you're not sure, click <strong>🚨 Escalate</strong>. It's better to send something to a manager than to approve real fraud.
                                </div>
                            </section>

                            {/* Column 2 — What things mean */}
                            <section>
                                <div className='text-sm font-bold mb-3' style={{color: '#0F172A'}}>
                                    🎨 Colors &amp; Risk Scores
                                </div>
                                <div className='text-xs mb-2' style={{color: '#475569'}}>
                                    Every transaction gets a <strong>Risk Score from 0 to 100</strong>. Higher = more suspicious. The score is shown as a colored badge.
                                </div>
                                {[
                                    ['#EF4444', '🔴 Critical (80–100)', 'INVESTIGATE IMMEDIATELY. This is the highest alert level.'],
                                    ['#F97316', '🟠 High Risk (60–79)', 'Review soon. Strong fraud signals present.'],
                                    ['#EAB308', '🟡 Needs Review (40–59)', 'Use your judgment. Could be fraud or could be fine.'],
                                    ['#22C55E', '🟢 Low Risk (below 40)', 'Lowest concern. Probably normal behavior.'],
                                ].map(([color, name, meaning]) => (
                                    <div key={name} className='flex gap-2 mb-2 rounded p-2' style={{background: '#F8FAFC', border: '1px solid #E2E8F0'}}>
                                        <span className='flex-shrink-0 w-3 h-3 mt-0.5 rounded-full' style={{background: color}} />
                                        <div>
                                            <div className='text-xs font-semibold' style={{color: '#0F172A'}}>{name}</div>
                                            <div className='text-xs' style={{color: '#475569'}}>{meaning}</div>
                                        </div>
                                    </div>
                                ))}

                                <div className='text-sm font-bold mt-4 mb-2' style={{color: '#0F172A'}}>
                                    🔍 The Left Panel (Filters)
                                </div>
                                {[
                                    ['Search box', 'Type a transaction ID, store name, card, or any keyword to find it instantly.'],
                                    ['Risk level buttons', 'Toggle which risk levels to show. Click a colored button to hide or show that category.'],
                                    ['Payment Type dropdown', 'Filter to only Online, In-Person, or ATM transactions.'],
                                    ['Sort Order dropdown', '"Highest Risk First" is the recommended default — keeps the most dangerous at top.'],
                                    ['Score Distribution Chart', 'The bar chart shows how many transactions fall in each score range. Drag the yellow line to change the minimum score threshold.'],
                                ].map(([term, meaning]) => (
                                    <div key={term} className='mb-1 text-xs'>
                                        <span className='font-semibold' style={{color: '#0F172A'}}>{term}:</span>{' '}
                                        <span style={{color: '#475569'}}>{meaning}</span>
                                    </div>
                                ))}
                            </section>

                            {/* Column 3 — Keyboard shortcuts */}
                            <section>
                                <div className='text-sm font-bold mb-3' style={{color: '#0F172A'}}>
                                    ⌨️ Keyboard Shortcuts
                                </div>
                                <div className='text-xs mb-2' style={{color: '#475569'}}>
                                    Using keyboard shortcuts makes reviewing much faster once you're comfortable.
                                </div>
                                <div className='space-y-1.5'>
                                    {SHORTCUTS.map(([k, v]) => (
                                        <div key={k} className='flex items-start gap-2 text-xs'>
                                            <kbd
                                                className='flex-shrink-0 px-2 py-0.5 rounded font-mono font-bold'
                                                style={{background: '#EFF6FF', color: '#1A6BFF', border: '1px solid #BFDBFE'}}
                                            >
                                                {k}
                                            </kbd>
                                            <span style={{color: '#475569'}}>{v}</span>
                                        </div>
                                    ))}
                                </div>

                                <div className='text-sm font-bold mt-4 mb-2' style={{color: '#0F172A'}}>
                                    📂 Evidence Tabs (in the center panel)
                                </div>
                                {[
                                    ['1 — Card History', 'Other transactions on the same card. Many transactions in a short time = possible card testing.'],
                                    ['2 — Device History', 'Other transactions from the same phone/computer. One device + many cards = coordinated fraud.'],
                                    ['3 — IP Address History', 'Other transactions from the same internet connection.'],
                                    ['4 — Store History', 'Other transactions at the same merchant. Shows if the amount is unusually large.'],
                                    ['5 — Activity Timeline', 'Everything that happened on all cards/devices within 30 minutes of this transaction.'],
                                ].map(([tab, meaning]) => (
                                    <div key={tab} className='mb-1 text-xs'>
                                        <span className='font-semibold' style={{color: '#0F172A'}}>{tab}:</span>{' '}
                                        <span style={{color: '#475569'}}>{meaning}</span>
                                    </div>
                                ))}
                            </section>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

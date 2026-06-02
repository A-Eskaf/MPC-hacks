/**
 * Format a date into a friendly, readable string.
 *
 * HOW TIMEZONES WORK HERE:
 *  - Online transactions  → shown in YOUR local timezone (detected from your IP address)
 *  - In-person / ATM      → always shown in UTC (coordinated world time, the standard
 *                           for physical-location transactions)
 *
 * @param {string|number} value   - ISO date string or Unix timestamp
 * @param {string}        timezone - IANA timezone name, e.g. "America/New_York"
 * @param {string}        channel  - transaction channel: "online", "in_person", "atm"
 * @returns {string}  Human-readable date, e.g. "Mon, May 30, 2026 at 2:35 PM EDT"
 */
export function formatDate(value, timezone = 'UTC', channel = '') {
    // Physical transactions always use UTC so timestamps are unambiguous
    const tz =
        channel === 'in_person' || channel === 'atm'
            ? 'UTC'
            : timezone || 'UTC';

    try {
        const date = new Date(value);
        if (isNaN(date.getTime())) return String(value);

        const main = new Intl.DateTimeFormat('en-US', {
            weekday: 'short',
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: tz,
            timeZoneName: 'short',
        }).format(date);

        return main;
    } catch {
        return String(value);
    }
}

/**
 * Short time format used in audit log entries.
 * Same timezone rules as formatDate.
 */
export function formatTime(value, timezone = 'UTC', channel = '') {
    const tz =
        channel === 'in_person' || channel === 'atm'
            ? 'UTC'
            : timezone || 'UTC';

    try {
        const date = new Date(value);
        if (isNaN(date.getTime())) return String(value);

        return new Intl.DateTimeFormat('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: tz,
            timeZoneName: 'short',
        }).format(date);
    } catch {
        return String(value);
    }
}

/**
 * Returns a short, friendly relative description of when something happened.
 * e.g. "just now", "3 minutes ago", "2 hours ago", "yesterday"
 */
export function formatRelative(value) {
    try {
        const date = new Date(value);
        if (isNaN(date.getTime())) return '';
        const diffMs = Date.now() - date.getTime();
        const diffMin = Math.floor(diffMs / 60000);
        if (diffMin < 1) return 'just now';
        if (diffMin < 60) return `${diffMin} min ago`;
        const diffH = Math.floor(diffMin / 60);
        if (diffH < 24) return `${diffH}h ago`;
        const diffD = Math.floor(diffH / 24);
        if (diffD === 1) return 'yesterday';
        return `${diffD} days ago`;
    } catch {
        return '';
    }
}

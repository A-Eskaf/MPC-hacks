import {useState, useEffect} from 'react';

/**
 * Detects the reviewer's timezone by asking a free IP-geolocation service.
 *
 * HOW IT WORKS:
 *  1. When the page loads we ask "https://ipapi.co/json/" for info about
 *     the current user's public IP address.
 *  2. The response includes a "timezone" field like "America/New_York".
 *  3. We use that to show all online transaction timestamps in your local time.
 *  4. If the request fails (offline, firewall, rate limit) we fall back to the
 *     timezone that your browser reports for your computer.
 *
 * @returns {string}  IANA timezone name, e.g. "America/New_York" or "Europe/Paris"
 */
export function useTimezone() {
    const [timezone, setTimezone] = useState(
        () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    );

    useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000); // 5 s timeout

        fetch('https://ipapi.co/json/', {signal: controller.signal})
            .then((r) => r.json())
            .then((data) => {
                if (!cancelled && data?.timezone) {
                    setTimezone(data.timezone);
                }
            })
            .catch(() => {
                // Silent fallback — browser timezone is already set as initial state
            })
            .finally(() => clearTimeout(timer));

        return () => {
            cancelled = true;
            controller.abort();
            clearTimeout(timer);
        };
    }, []);

    return timezone;
}

// Fetches NASA's Astronomy Picture of the Day and writes src/data/apod.json.
// The file is only replaced once the response has been validated, so a NASA
// outage leaves the last good picture in place instead of breaking the build.
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const FEED = 'https://science.nasa.gov/wp-json/wp/v2/apod-basic?per_page=1';
const OUTPUT = new URL('../src/data/apod.json', import.meta.url);
const ATTEMPTS = 4;
const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|vimeo\.com|nasa\.gov)$/;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function toText(html = '') {
	return html
		.replace(/<[^>]*>/g, ' ')
		.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, code) => {
			if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? match;
			const hex = code[1].toLowerCase() === 'x';
			return String.fromCodePoint(parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10));
		})
		.replace(/\s+/g, ' ')
		.replace(/\s+([.,;:!?)])/g, '$1')
		.trim();
}

function httpsUrl(value, hosts) {
	try {
		const url = new URL(value.replace(/&(amp|#0?38);/g, '&'), 'https://science.nasa.gov');
		return url.protocol === 'https:' && hosts.test(url.hostname) ? url.href : null;
	} catch {
		return null;
	}
}

export function normalize(items) {
	const item = Array.isArray(items) ? items[0] : null;
	if (!item) throw new Error('Feed returned no entries');

	const title = toText(item.title);
	const explanation = toText(item.explanation).replace(/^Explanation:\s*/i, '');
	const image = httpsUrl(item.hdurl ?? '', /(^|\.)nasa\.gov$/);
	// The feed's own `url` is the article page, so videos come from the embed.
	const embed = item.media_type === 'video' && item.basic_html?.match(/<iframe[^>]*\ssrc=["']([^"']+)/i)?.[1];
	const video = embed ? httpsUrl(embed, VIDEO_HOSTS) : null;
	const url = video ?? image;

	if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date ?? '')) throw new Error(`Unexpected date: ${item.date}`);
	if (!title || !explanation) throw new Error('Entry has no title or explanation');
	if (!url || /nasa-logo/i.test(url)) throw new Error(`No usable image or video for ${item.date}`);

	return { date: item.date, title, explanation, media_type: video ? 'video' : 'image', url, hdurl: image };
}

async function fetchFeed() {
	for (let attempt = 1; ; attempt++) {
		try {
			const response = await fetch(FEED, { signal: AbortSignal.timeout(30_000) });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return normalize(await response.json());
		} catch (error) {
			console.error(`Attempt ${attempt}/${ATTEMPTS} failed: ${error.message}`);
			if (attempt === ATTEMPTS) throw error;
			await new Promise((resolve) => setTimeout(resolve, attempt * 15_000));
		}
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const apod = await fetchFeed();
	await mkdir(new URL('.', OUTPUT), { recursive: true });
	await writeFile(OUTPUT, `${JSON.stringify(apod, null, 2)}\n`);
	console.log(`Saved APOD ${apod.date}: ${apod.title} (${apod.media_type})`);
}

import { describe, expect, it } from 'bun:test';
import { bundleFile, mayReloadFor, versionUrl } from '../bundle';

describe('bundleFile', () => {
	it('names the deployed bundle a module was loaded from', () => {
		expect(bundleFile('https://ha.example.com/local/ha-dashboards/dashboards-46b020252384.js')).toBe(
			'dashboards-46b020252384.js',
		);
		expect(bundleFile('https://ha.example/local/ha-dashboards/dashboards-46b020252384.js?v=1')).toBe(
			'dashboards-46b020252384.js',
		);
	});

	it('is null anywhere else (a local or test build, an inline bundle)', () => {
		expect(bundleFile('file:///tmp/dashboards.js')).toBeNull();
		expect(bundleFile('data:text/javascript;base64,AAAA')).toBeNull();
		expect(bundleFile(undefined)).toBeNull();
	});
});

describe('versionUrl', () => {
	it('is version.json beside the bundle, wherever it is served, asked for by the running bundle', () => {
		expect(versionUrl('https://ha.example.com/local/ha-dashboards/dashboards-46b020252384.js')).toBe(
			'https://ha.example.com/local/ha-dashboards/version.json?for=dashboards-46b020252384.js',
		);
		expect(versionUrl('https://ha.example.com/raineworks_dashboards/dashboards-46b020252384.js')).toBe(
			'https://ha.example.com/raineworks_dashboards/version.json?for=dashboards-46b020252384.js',
		);
		expect(versionUrl('file:///tmp/dashboards.js')).toBeNull();
	});
});

describe('mayReloadFor', () => {
	const tab = () => {
		const kept = new Map<string, string>();
		return {
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, v: string) => void kept.set(key, v),
		};
	};

	it('lets a tab reload itself once for each new bundle, never again and again', () => {
		const storage = tab();
		expect(mayReloadFor('dashboards-bbbbbbbbbbbb.js', () => storage)).toBe(true);
		// The reload brought the old bundle back
		expect(mayReloadFor('dashboards-bbbbbbbbbbbb.js', () => storage)).toBe(false);
		expect(mayReloadFor('dashboards-bbbbbbbbbbbb.js', () => storage)).toBe(false);
		expect(mayReloadFor('dashboards-cccccccccccc.js', () => storage)).toBe(true);
	});

	it('is false where the tab can keep nothing', () => {
		expect(
			mayReloadFor('dashboards-bbbbbbbbbbbb.js', () => {
				throw new DOMException('Denied', 'SecurityError');
			}),
		).toBe(false);
	});
});

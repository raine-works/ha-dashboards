import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { render } from 'preact';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { CheckRow } from '../ui/check-row';

/** As much of a DOM node as Preact needs to draw into. */
class FakeNode {
	childNodes: FakeNode[] = [];
	parentNode: FakeNode | null = null;
	attributes: Record<string, string> = {};
	listeners: Record<string, (event: object) => void> = {};
	style = {};
	/** Preact names an event in lower case only when the node has its handler property. */
	onerror = null;
	onclick = null;
	data = '';
	ownerDocument = { createElementNS: (_: string, name: string) => new FakeNode(name) };
	constructor(
		readonly localName: string,
		readonly nodeType = 1,
	) {}
	get firstChild() {
		return this.childNodes[0] ?? null;
	}
	get nextSibling(): FakeNode | null {
		const siblings = this.parentNode?.childNodes ?? [];
		return siblings[siblings.indexOf(this) + 1] ?? null;
	}
	insertBefore(node: FakeNode, before: FakeNode | null) {
		node.parentNode?.removeChild(node);
		node.parentNode = this;
		this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
		return node;
	}
	appendChild(node: FakeNode) {
		return this.insertBefore(node, null);
	}
	removeChild(node: FakeNode) {
		this.childNodes = this.childNodes.filter((n) => n !== node);
		node.parentNode = null;
	}
	remove() {
		this.parentNode?.removeChild(this);
	}
	contains(node: FakeNode | null): boolean {
		return node === this || this.childNodes.some((n) => n.contains(node));
	}
	setAttribute(name: string, value: string) {
		this.attributes[name] = String(value);
	}
	removeAttribute(name: string) {
		delete this.attributes[name];
	}
	addEventListener(type: string, listener: (event: object) => void) {
		this.listeners[type.toLowerCase()] = listener;
	}
	removeEventListener() {}
	get text(): string {
		return this.data + this.childNodes.map((n) => n.text).join('');
	}
	find(name: string): FakeNode | undefined {
		if (this.localName === name) return this;
		for (const node of this.childNodes) {
			const found = node.find(name);
			if (found) return found;
		}
		return undefined;
	}
}

const realDocument = globalThis.document;
beforeAll(() => {
	const text = (data: string) => Object.assign(new FakeNode('#text', 3), { data });
	const element = (name: string) => new FakeNode(name);
	Object.assign(globalThis, {
		document: {
			createTextNode: text,
			createElement: element,
			createElementNS: (_: string, name: string) => element(name),
		},
	});
});
afterAll(() => {
	Object.assign(globalThis, { document: realDocument });
});

/** Draws into `root`, and waits for the renders its effects ask for. */
async function draw(what: Parameters<typeof render>[0], root = new FakeNode('div')) {
	render(what, root as unknown as Element);
	await Bun.sleep(5);
	return root;
}

const person = (picture?: string) => (
	<Avatar>
		{picture && <AvatarImage src={picture} />}
		<AvatarFallback>AR</AvatarFallback>
	</Avatar>
);

describe("a person's avatar", () => {
	it('shows their initials when they have no picture', async () => {
		expect((await draw(person())).text).toBe('AR');
		// An AvatarImage without a src is the same
		const empty = (
			<Avatar>
				<AvatarImage />
				<AvatarFallback>AR</AvatarFallback>
			</Avatar>
		);
		expect((await draw(empty)).text).toBe('AR');
	});

	it('shows the picture instead, until it fails to load or is taken away', async () => {
		const root = await draw(person('/alex.jpg'));
		expect(root.find('img')).toBeDefined();
		expect(root.text).toBe('');
		await draw(person(), root);
		expect(root.text).toBe('AR');
		await draw(person('/gone.jpg'), root);
		expect(root.text).toBe('');
		const img = root.find('img');
		img?.listeners.error?.call(img, { type: 'error' });
		await Bun.sleep(5);
		expect(root.find('img')).toBeUndefined();
		expect(root.text).toBe('AR');
	});
});

describe('a CheckRow', () => {
	const label = async (description?: string) => {
		const root = await draw(
			<CheckRow
				checked={false}
				onCheckedChange={() => {}}
				label="Living Room + Kitchen"
				detail={description ? undefined : 'Playing'}
				description={description}
			/>,
		);
		const find = (node: FakeNode): FakeNode | undefined =>
			node.childNodes.some((n) => n.data === 'Living Room + Kitchen')
				? node
				: node.childNodes.map(find).find((n) => n !== undefined);
		return { text: root.text, classes: find(root)?.attributes.class ?? '' };
	};

	it('gives a long description its own line, so the name is never squeezed out', async () => {
		const row = await label('Group of 2 · hears it together');
		expect(row.text).toBe('Living Room + KitchenGroup of 2 · hears it together');
		expect(row.classes).not.toContain('truncate');
	});

	it('keeps the name on one line beside a word', async () => {
		expect((await label()).classes).toContain('truncate');
	});
});

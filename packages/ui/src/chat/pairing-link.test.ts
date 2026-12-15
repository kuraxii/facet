import { describe, expect, it } from "vitest";
import { formatPairingLink, parsePairingLink, parseRemotePort } from "./pairing-link.ts";

describe("pairing-link", () => {
	it("formats and parses IPv4 pairing links", () => {
		const link = formatPairingLink("192.168.1.20", 6767, "abc_123-XYZ");
		expect(link).toBe("facet://192.168.1.20:6767?code=abc_123-XYZ");
		expect(parsePairingLink(link)).toEqual({
			host: "192.168.1.20",
			port: 6767,
			endpoint: "192.168.1.20:6767",
			code: "abc_123-XYZ",
		});
	});

	it("formats and parses IPv6 pairing links", () => {
		const link = formatPairingLink("fd7a:115c:a1e0::1", 6767, "code-1");
		expect(link).toBe("facet://[fd7a:115c:a1e0::1]:6767?code=code-1");
		expect(parsePairingLink(`  ${link}  `)).toEqual({
			host: "fd7a:115c:a1e0::1",
			port: 6767,
			endpoint: "[fd7a:115c:a1e0::1]:6767",
			code: "code-1",
		});
	});

	it("rejects malformed pairing links", () => {
		expect(parsePairingLink("http://192.168.1.20:6767?code=abc")).toBeUndefined();
		expect(parsePairingLink("facet://192.168.1.20?code=abc")).toBeUndefined();
		expect(parsePairingLink("facet://192.168.1.20:6767")).toBeUndefined();
		expect(parsePairingLink("facet://192.168.1.20:99999?code=abc")).toBeUndefined();
	});

	it("validates remote ports", () => {
		expect(parseRemotePort("6767")).toBe(6767);
		expect(parseRemotePort(" 1 ")).toBe(1);
		expect(parseRemotePort("65535")).toBe(65535);
		expect(parseRemotePort("0")).toBeUndefined();
		expect(parseRemotePort("65536")).toBeUndefined();
		expect(parseRemotePort("67.5")).toBeUndefined();
		expect(parseRemotePort("abc")).toBeUndefined();
	});
});

const Imap = require("imap");
const { simpleParser } = require("mailparser");
const { htmlToText } = require("html-to-text");

const STELLAR_SUBJECT = "Stellar MLS - New Authentication Request";
const STELLAR_SUBJECT_HINT = "Stellar MLS";
const CODE_PREFIX = "Your Stellar MLS One-Time Passcode is:";
const MAX_EMAIL_AGE_MS = 15 * 60 * 1000;
const IMAP_MAX_RETRIES = Number(process.env.IMAP_MAX_RETRIES) || 3;
const SUBJECT_SEARCH_ATTEMPTS = [
	[["HEADER", "SUBJECT", STELLAR_SUBJECT]],
	[["HEADER", "SUBJECT", STELLAR_SUBJECT_HINT]],
	["UNSEEN", ["HEADER", "SUBJECT", STELLAR_SUBJECT]],
	["UNSEEN", ["HEADER", "SUBJECT", STELLAR_SUBJECT_HINT]],
];
const HTML_TO_TEXT_OPTIONS = {
	wordwrap: false,
	selectors: [
		{ selector: "a", options: { ignoreHref: true } },
		{ selector: "img", format: "skip" },
	],
};

function createImapConfig() {
	return {
		user: process.env.IMAP_USER,
		password: process.env.IMAP_PASS,
		host: process.env.IMAP_HOST,
		port: Number(process.env.IMAP_PORT) || 993,
		tls: process.env.IMAP_TLS === "true",
		tlsOptions: {
			rejectUnauthorized: false,
			family: Number(process.env.IMAP_FAMILY) || 4,
			servername: process.env.IMAP_HOST,
		},
		connTimeout: Number(process.env.IMAP_CONN_TIMEOUT) || 15000,
		authTimeout: Number(process.env.IMAP_AUTH_TIMEOUT) || 10000,
	};
}

function ensureEnv() {
	const required = ["IMAP_USER", "IMAP_PASS", "IMAP_HOST"];
	const missing = required.filter((name) => !process.env[name]);

	if (missing.length > 0) {
		throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
	}
}

function cleanupImap(imap) {
	if (imap.state !== "disconnected") {
		imap.end();
	}
}

function openInbox(imap) {
	return new Promise((resolve, reject) => {
		imap.openBox("INBOX", true, (error, box) => {
			if (error) {
				reject(error);
				return;
			}

			resolve(box);
		});
	});
}

function connectAndRunImap(handler) {
	return new Promise((resolve, reject) => {
		const imap = new Imap(createImapConfig());
		let settled = false;

		const resolveOnce = (value) => {
			if (settled) {
				return;
			}

			settled = true;
			resolve(value);
		};

		const rejectOnce = (error) => {
			if (settled) {
				return;
			}

			settled = true;
			reject(error);
		};

		imap.once("ready", async () => {
			try {
				await openInbox(imap);
				const result = await handler(imap);
				cleanupImap(imap);
				resolveOnce(result);
			} catch (error) {
				cleanupImap(imap);
				rejectOnce(error);
			}
		});

		imap.once("error", (error) => {
			cleanupImap(imap);
			rejectOnce(error);
		});

		imap.connect();
	});
}

async function withImap(handler) {
	let lastError;

	for (let attempt = 1; attempt <= IMAP_MAX_RETRIES; attempt += 1) {
		try {
			return await connectAndRunImap(handler);
		} catch (error) {
			lastError = error;

			if (attempt === IMAP_MAX_RETRIES || error?.source !== "timeout") {
				break;
			}

			console.warn(`IMAP connection timeout on attempt ${attempt}/${IMAP_MAX_RETRIES}, retrying`);
		}
	}

	throw lastError;
}

function getHtmlAsText(html) {
	if (!html) {
		return "";
	}

	const normalizedHtml =
		typeof html === "string"
			? html
			: Buffer.isBuffer(html)
				? html.toString("utf8")
				: html.toString();

	return htmlToText(normalizedHtml, HTML_TO_TEXT_OPTIONS);
}

function getEmailSource(email) {
	return email.text || getHtmlAsText(email.html);
}

function extractCodeFromSource(source) {
	const match = source.match(new RegExp(`${CODE_PREFIX}\\s*(\\d{6})`, "i"));
	return match ? match[1] : null;
}

function fetchMessageByUid(imap, uid) {
	return new Promise((resolve, reject) => {
		let rawMessage = "";
		let settled = false;

		const fetch = imap.fetch(uid, { bodies: "" });

		fetch.on("message", (message) => {
			message.on("body", (stream) => {
				stream.on("data", (chunk) => {
					rawMessage += chunk.toString("utf8");
				});
			});

			message.once("end", async () => {
				if (settled) {
					return;
				}

				settled = true;

				try {
					resolve(await simpleParser(rawMessage));
				} catch (error) {
					reject(error);
				}
			});
		});

		fetch.once("error", (error) => {
			reject(error);
		});
	});
}

function searchUids(imap, criteria) {
	return new Promise((resolve, reject) => {
		imap.search(criteria, (error, results) => {
			if (error) {
				reject(error);
				return;
			}

			resolve(results || []);
		});
	});
}

function normalizeSubject(subject) {
	return subject
		.toLowerCase()
		.replace(/^(re|fw|fwd)\s*:\s*/gi, "")
		.replace(/\s+/g, " ")
		.trim();
}

function subjectMatches(subject) {
	const normalizedSubject = normalizeSubject(subject);
	const normalizedTarget = normalizeSubject(STELLAR_SUBJECT);

	return normalizedSubject.includes(normalizedTarget);
}

async function searchEmail(imap, criteria) {
	const uids = await searchUids(imap, criteria);

	if (uids.length === 0) {
		return null;
	}

	const latestUid = Math.max(...uids);
	const email = await fetchMessageByUid(imap, latestUid);

	return subjectMatches(email.subject || "") ? email : null;
}

async function findLatestMatchingEmail() {
	return withImap(async (imap) => {
		for (const criteria of SUBJECT_SEARCH_ATTEMPTS) {
			try {
				const email = await searchEmail(imap, criteria);
				if (email) {
					return email;
				}
			} catch (error) {
				console.warn("Search attempt failed for", criteria, error?.message || error);
			}
		}

		return null;
	});
}

function getEmailAgeMs(dateValue) {
	const emailDate = new Date(dateValue);

	if (Number.isNaN(emailDate.getTime())) {
		return null;
	}

	return Date.now() - emailDate.getTime();
}

function getErrorResponse(error) {
	const message = error?.message || "Internal server error";

	if (error?.source === "timeout" || /timed out/i.test(message)) {
		return {
			status: 504,
			body: { error: "IMAP connection timed out" },
		};
	}

	if (error?.source === "timeout-auth" || /auth/i.test(message)) {
		return {
			status: 502,
			body: { error: "IMAP authentication failed" },
		};
	}

	return {
		status: 500,
		body: { error: "Internal server error" },
	};
}

function getCodeResponse(email) {
	const ageMs = getEmailAgeMs(email.date);

	if (ageMs === null) {
		return { status: 500, body: { error: "Email date is invalid" } };
	}

	if (ageMs < 0) {
		return { status: 500, body: { error: "Email date is in the future" } };
	}

	if (ageMs > MAX_EMAIL_AGE_MS) {
		return { status: 410, body: { error: "Email code expired" } };
	}

	const code = extractCodeFromSource(getEmailSource(email));

	if (!code) {
		return { status: 404, body: { error: "Code not found in email" } };
	}

	console.log(`Found code ${code} from email dated ${email.date} (age: ${Math.round(ageMs / 1000)}s)`);
	return { status: 200, body: { code } };
}

module.exports = function registerFindEmailCodesRoute(app) {
	app.get("/find-email-codes", async (_req, res) => {
		try {
			ensureEnv();

			const email = await findLatestMatchingEmail();
			if (!email) {
				return res.status(404).json({ error: "Email not found" });
			}

			const response = getCodeResponse(email);
			return res.status(response.status).json(response.body);
		} catch (error) {
			console.error("find-email-codes request failed", error);
			const errorResponse = getErrorResponse(error);
			return res.status(errorResponse.status).json(errorResponse.body);
		}
	});
};

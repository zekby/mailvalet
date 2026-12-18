// Sign-in mail: telling it apart from other mail, and reading the code or confirm link out of it.
// Standard headers/markup (`OTP-Token`, Schema.org `ConfirmAction`) are checked before word-based heuristics.
import { otpTokenOf } from "./otp-standards.ts";

export { confirmActionLinkOf, formatOtpToken, otpTokenOf } from "./otp-standards.ts";

/** Text as words are compared here: lowercase and without accents, so `Código` and `codigo` are one word, as are `ı` and `i`. */
const plain = (text: string): string => text.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replaceAll("ı", "i");

const ENGLISH = [
	"verification code",
	"verify your",
	"confirm your (?:e-?mail|account|address|identity)",
	"one[- ]time (?:pass(?:word|code)|code|pin)",
	"otp",
	"2fa",
	"two[- ](?:factor|step)",
	"sign[- ]?in (?:code|link|attempt)",
	"log[- ]?in (?:code|link|attempt)",
	"security (?:code|alert|notice)",
	"access code",
	"passcode",
	"authentication code",
	"recovery code",
	"account recovery",
	"password reset",
	"reset your password",
	"change your password",
	"magic link",
	"new (?:sign[- ]?in|log[- ]?in|device)",
];
/** The same kinds of mail in other languages, as their senders usually word them. */
const OTHER = [
	// Turkish
	...["doğrulama kodu", "onay kodu", "giriş kodu", "güvenlik kodu", "güvenlik uyarısı", "tek kullanımlık", "şifre sıfırla", "şifrenizi sıfırla", "parola sıfırla", "hesabınızı doğrula", "e-postanızı doğrula"],
	// German
	...["bestätigungscode", "verifizierungscode", "sicherheitscode", "anmeldecode", "zugangscode", "einmalcode", "einmalpasswort", "einmalkennwort", "passwort zurücksetzen", "passwort ändern", "sicherheitswarnung", "sicherheitshinweis", "neue anmeldung"],
	// French
	...["code de (?:vérification|confirmation|sécurité|connexion|validation)", "code à usage unique", "mot de passe à usage unique", "mot de passe oublié", "réinitialis\\w+ (?:de |du |votre |le )*mot de passe", "alerte de sécurité", "nouvelle connexion"],
	// Spanish and Portuguese
	...["código de (?:verificación|verificação|confirmación|confirmação|seguridad|segurança|acceso|acesso|inicio de sesión|login|un solo uso|uso único)", "contraseña de un solo uso", "restablec\\w+ (?:tu |su |la |de )*contraseña", "cambiar (?:tu |su |la )contraseña"],
	...["alerta de seguridad", "alerta de segurança", "nuevo inicio de sesión", "novo login", "redefini\\w+ (?:sua |a |de )*senha", "repor a palavra-passe"],
	// Italian
	...["codice di (?:verifica|conferma|sicurezza|accesso)", "codice monouso", "password monouso", "reimposta\\w* (?:la |della )*password", "avviso di sicurezza", "nuovo accesso"],
	// Dutch
	...["verificatiecode", "bevestigingscode", "beveiligingscode", "inlogcode", "eenmalige code", "eenmalig wachtwoord", "wachtwoord (?:opnieuw instellen|herstellen|resetten)", "beveiligingsmelding", "nieuwe aanmelding"],
	// Russian
	...["код подтверждения", "проверочный код", "код безопасности", "код для входа", "одноразовый (?:код|пароль)", "сброс пароля", "восстановление пароля", "новый вход"],
	// Japanese, Chinese, Korean
	...["認証コード", "確認コード", "検証コード", "セキュリティコード", "ワンタイム", "パスワードの(?:再設定|リセット)", "パスワード再設定", "新しいログイン"],
	...["验证码", "驗證碼", "校验码", "安全码", "动态密码", "一次性密码", "重置密码", "重設密碼", "登录验证"],
	...["인증 ?코드", "인증 ?번호", "보안 ?코드", "일회용 비밀번호", "비밀번호 재설정", "보안 알림"],
];

const isAscii = (text: string): boolean => /^[\x20-\x7e]*$/.test(text);
/**
 * One pattern of many words, for `plain` text. `\b` knows only ASCII letters, so only a word of them is held to its edges.
 * `open`: the word may go on, as a stem does: `sıfırla`, `sıfırlayın`.
 */
function wordsOf(words: readonly string[], open = false): string {
	const all = words.map(plain);
	const edged = all.filter(isAscii);
	const loose = all.filter((word) => !isAscii(word));
	return [...(edged.length > 0 ? [`\\b(?:${edged.join("|")})${open ? "" : "\\b"}`] : []), ...loose].join("|");
}

const SECURITY = new RegExp(`${wordsOf(ENGLISH)}|${wordsOf(OTHER, true)}`);

/** Whether a mail looks like a sign-in code, a password reset or a security alert, from `OTP-Token` or its subject and first lines. */
export const isSecurityMail = (subject: string, preview: string, otpToken?: string | null): boolean => otpTokenOf(otpToken) !== null || SECURITY.test(plain(`${subject}\n${preview}`));

/** A word that names a code. `code` also ends a longer word: `Bestätigungscode`, `verificatiecode`. */
const CODE_WORD = new RegExp(wordsOf(["\\w*code", "kod", "kodu", "kodunuz", "otp", "pin", "password", "código", "codice", "clave", "contraseña", "senha", "passwort", "kennwort", "wachtwoord", "şifre", "parola", "код", "пароль", "コード", "パスワード", "验证码", "驗證碼", "密码", "密碼", "코드", "인증 ?번호"]));
/** 4 to 8 digits, alone or in two groups ("123 456", "123-456"), not part of a longer number or word. */
const DIGITS = /(?<![\w.,/:+-])(\d{3,4}[ -]\d{3,4}|\d{4,8})(?![\w/:+-]|[.,]\d)/g;
/** Capital letters and digits, alone or in two groups ("G7K2QX", "ABCD-1234"). It counts only with both a letter and a digit in it. */
const MIXED = /(?<![\w.,/:+@#-])([A-Z0-9]{3,5}-[A-Z0-9]{3,5}|[A-Z0-9]{5,10})(?![\w/:+@-]|[.,]\w)/g;
/** How far before the digits a code word still names them. */
const NEAR_CHARS = 80;
const YEAR = /^(?:19|20)\d\d$/;

type Scored = { code: string; score: number };

/** How much the text around a match says it is the code: a code word before or after it, a line of its own, the subject. */
function around(text: string, match: RegExpMatchArray, subject: boolean): number {
	const at = match.index ?? 0;
	const before = plain(text.slice(Math.max(0, at - NEAR_CHARS), at));
	const after = plain(text.slice(at + match[0].length, at + match[0].length + NEAR_CHARS));
	const line = text.slice(text.lastIndexOf("\n", at) + 1).split("\n")[0] ?? "";
	return (CODE_WORD.test(before) ? 3 : CODE_WORD.test(after) ? 2 : 0) + (line.trim() === match[0] ? 2 : 0) + (subject ? 1 : 0);
}

function scoreIn(text: string, subject: boolean): Scored[] {
	const found: Scored[] = [];
	for (const match of text.matchAll(DIGITS)) {
		const code = (match[1] ?? "").replace(/[ -]/g, "");
		found.push({ code, score: around(text, match, subject) + (code.length === 6 ? 2 : 0) - (YEAR.test(code) ? 3 : 0) });
	}
	for (const match of text.matchAll(MIXED)) {
		const code = match[1] ?? "";
		if (/[A-Z]/.test(code) && /\d/.test(code)) found.push({ code, score: around(text, match, subject) });
	}
	return found;
}

/** The code a sign-in mail carries; null when none stands out. */
export function codeOf(subject: string, body: string): string | null {
	const best = [...scoreIn(subject, true), ...scoreIn(body, false)].sort((a, b) => b.score - a.score)[0];
	return best && best.score >= 3 ? best.code : null;
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/g;
const LINK_WORD = /verif|confirm|activat|magic|token|signin|sign-in|login|log-in|auth|reset|validate|callback|invite|accept|code=|otp/i;

/** The link a confirm or sign-in mail asks the reader to open; null when none looks like one. */
export function linkOf(body: string): string | null {
	for (const match of body.matchAll(URL_IN_TEXT)) {
		const url = match[0].replace(/[.,;!?]+$/, "");
		if (!URL.canParse(url)) continue;
		const parsed = new URL(url);
		if (LINK_WORD.test(parsed.pathname + parsed.search)) return url;
	}
	return null;
}

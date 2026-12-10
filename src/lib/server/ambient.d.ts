declare module 'bcryptjs' {
	export function hash(s: string, salt: number | string): Promise<string>;
	export function compare(s: string, hash: string): Promise<boolean>;
	export function hashSync(s: string, salt?: number | string): string;
	export function compareSync(s: string, hash: string): boolean;
	const _default: {
		hash: typeof hash;
		compare: typeof compare;
		hashSync: typeof hashSync;
		compareSync: typeof compareSync;
	};
	export default _default;
}

declare module 'nodemailer' {
	export interface Transporter {
		sendMail(mailOptions: Record<string, unknown>): Promise<{ messageId?: string }>;
	}
	export function createTransport(transport: Record<string, unknown>): Transporter;
	const _default: {
		createTransport: typeof createTransport;
	};
	export default _default;
}

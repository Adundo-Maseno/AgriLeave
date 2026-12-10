import 'dotenv/config';
import mysql, { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from './schema';

export type { Pool, PoolConnection, RowDataPacket, ResultSetHeader };
export type DbSchema = typeof schema;
export type DrizzleDb = MySql2Database<DbSchema>;
export type DbTransaction = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

function getDbConfig() {
	const host = process.env.DB_HOST || '127.0.0.1';
	const port = Number(process.env.DB_PORT || '3306');
	const database = process.env.DB_NAME || 'agrileave';
	const user = process.env.DB_USER || 'root';
	const password = process.env.DB_PASSWORD || '';
	const connectionLimit = Number(process.env.DB_CONNECTION_LIMIT || '10');

	return {
		host,
		port: Number.isFinite(port) && port > 0 ? port : 3306,
		database,
		user,
		password,
		connectionLimit: Number.isFinite(connectionLimit) && connectionLimit > 0 ? connectionLimit : 10,
		waitForConnections: true,
		queueLimit: 0,
		enableKeepAlive: true,
		keepAliveInitialDelay: 30000,
		dateStrings: ['DATE'] as ['DATE'],
		decimalNumbers: true
	};
}

export const pool: Pool = mysql.createPool(getDbConfig());
export const db: DrizzleDb = drizzle(pool, { schema, mode: 'default' });

export async function withDbTransaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
	return db.transaction(fn);
}

/**
 * Execute a parameterized SQL query against the shared connection pool.
 */
export async function query<T = RowDataPacket>(
	sql: string,
	params: unknown[] = []
): Promise<T[]> {
	const [rows] = await pool.execute<RowDataPacket[]>(sql, params as never[]);
	return rows as T[];
}

/**
 * Execute a parameterized SQL query and return the first row, or null if none.
 */
export async function queryOne<T = RowDataPacket>(
	sql: string,
	params: unknown[] = []
): Promise<T | null> {
	const rows = await query<T>(sql, params);
	return rows.length > 0 ? rows[0] : null;
}

/**
 * Execute a callback inside a database transaction (BEGIN / COMMIT / ROLLBACK).
 * Always releases the connection back to the pool.
 */
export async function withTransaction<T>(
	fn: (conn: PoolConnection) => Promise<T>
): Promise<T> {
	const conn = await pool.getConnection();
	try {
		await conn.beginTransaction();
		const result = await fn(conn);
		await conn.commit();
		return result;
	} catch (err) {
		try {
			await conn.rollback();
		} catch (rollbackErr) {
			console.error('[db] Transaction rollback failed:', rollbackErr);
		}
		throw err;
	} finally {
		conn.release();
	}
}

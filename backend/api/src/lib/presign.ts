import { AwsClient } from "aws4fetch";
import type { AppEnv } from "../env";

/**
 * URL signées R2 (API S3) : le fichier va directement du client vers R2,
 * sans passer par le Worker (10 ms de CPU, 128 Mo de mémoire : il ne pourrait pas le porter).
 */
export function r2Endpoint(env: Pick<AppEnv, "R2_ACCOUNT_ID" | "R2_JURISDICTION">): string {
  const j = env.R2_JURISDICTION ? `${env.R2_JURISDICTION}.` : "";
  return `https://${env.R2_ACCOUNT_ID}.${j}r2.cloudflarestorage.com`;
}

function client(env: AppEnv): AwsClient {
  return new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
}

function objectUrl(env: AppEnv, key: string): URL {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`${r2Endpoint(env)}/${env.R2_BUCKET}/${path}`);
}

export async function presignPut(env: AppEnv, key: string, contentType: string, ttlSec: number): Promise<string> {
  const url = objectUrl(env, key);
  url.searchParams.set("X-Amz-Expires", String(ttlSec));
  const signed = await client(env).sign(new Request(url, { method: "PUT", headers: { "content-type": contentType } }), {
    aws: { signQuery: true },
  });
  return signed.url;
}

export async function presignGet(env: AppEnv, key: string, ttlSec: number, downloadName?: string): Promise<string> {
  const url = objectUrl(env, key);
  url.searchParams.set("X-Amz-Expires", String(ttlSec));
  if (downloadName) url.searchParams.set("response-content-disposition", `attachment; filename="${downloadName}"`);
  const signed = await client(env).sign(new Request(url, { method: "GET" }), { aws: { signQuery: true } });
  return signed.url;
}

// Local Vite dev server by default; set SAMEPAGE_BASE_URL to test a deployment.
export const BASE_URL = (process.env.SAMEPAGE_BASE_URL || "http://127.0.0.1:5173").replace(/\/$/, "");
export const DEPLOYED = Boolean(process.env.SAMEPAGE_BASE_URL);

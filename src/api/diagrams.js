import axios from "axios";
import { backendUrl } from "../config";

const apiKey = globalThis.__DRAWDB_CONFIG__?.apiKey;

const client = axios.create({
  baseURL: `${backendUrl}/api/v1`,
  headers: apiKey ? { "X-API-Key": apiKey } : {},
});

// Diagram shape used by the editor's cloudSave/cloudLoad extension points.
export async function getDiagram(id) {
  try {
    const { data } = await client.get(`/diagrams/${id}/schema`);
    return data;
  } catch (err) {
    if (err?.response?.status === 404) return null;
    throw err;
  }
}

export async function putDiagram(id, diagram) {
  const { data } = await client.put(`/diagrams/${id}/schema`, diagram);
  return data;
}

export async function listDiagrams() {
  const { data } = await client.get("/diagrams");
  return data.diagrams ?? [];
}

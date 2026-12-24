import axios, { type AxiosRequestConfig, type AxiosResponse } from "axios";
import { globalHttpAgent, globalHttpsAgent } from "request-filtering-agent";

/**
 * Downloads text from the public internet, and never from this computer or the home network. The agents check the
 * real address while connecting, after the DNS lookup and on every redirect, so a link that only looks public
 * can't sneak through.
 *
 * @param options must say how long it may take and how big it may be
 * @throws AxiosError for network trouble
 */
export function downloadPublicText(
  url: string,
  options: AxiosRequestConfig & { timeout: number; maxContentLength: number },
): Promise<AxiosResponse<string>> {
  return axios.get<string>(url, {
    ...options,
    httpAgent: globalHttpAgent,
    httpsAgent: globalHttpsAgent,
    proxy: false, // a proxy from the environment would skip the address check
    responseType: "text",
  });
}

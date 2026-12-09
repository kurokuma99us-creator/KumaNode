/**
 * @file Persisted network listener settings (`remoteEnabled`, `allowedHosts`, `demoPortStart`) with live rebind hook.
 */
import type { NetworkConfig } from '../../shared/domain/platform.ts';
import type { Repositories } from '../db/index.ts';
import { DEFAULT_DEMO_PORT_START } from '../infra/env-config.ts';
import { defaultNetworkConfig, normalizeAllowedHost } from '../infra/network.ts';

const NETWORK_CONFIG_KEY = 'network:config';

/** Manages persisted network access policy and triggers live listener rebind when toggled. */
export class NetworkService {
  private readonly repos: Repositories;
  private config: NetworkConfig;
  private onRebind?: (config: NetworkConfig) => Promise<void>;

  constructor(repos: Repositories) {
    this.repos = repos;
    this.config = this.load();
  }

  setRebindHandler(handler: (config: NetworkConfig) => Promise<void>): void {
    this.onRebind = handler;
  }

  getConfig(): NetworkConfig {
    return this.config;
  }

  private load(): NetworkConfig {
    const raw = this.repos.meta.getSetting(NETWORK_CONFIG_KEY);
    if (!raw) return defaultNetworkConfig(DEFAULT_DEMO_PORT_START);
    try {
      const parsed = JSON.parse(raw) as Partial<NetworkConfig>;
      return {
        remoteEnabled: Boolean(parsed.remoteEnabled),
        allowedHosts: Array.isArray(parsed.allowedHosts)
          ? parsed.allowedHosts.map(item => normalizeAllowedHost(String(item))).filter(Boolean)
          : [],
        demoPortStart:
          typeof parsed.demoPortStart === 'number' && parsed.demoPortStart >= 1024
            ? parsed.demoPortStart
            : DEFAULT_DEMO_PORT_START,
      };
    } catch {
      return defaultNetworkConfig(DEFAULT_DEMO_PORT_START);
    }
  }

  async updateConfig(nextInput: Partial<NetworkConfig>): Promise<NetworkConfig> {
    const prevRemote = this.config.remoteEnabled;
    const cleanedHosts =
      nextInput.allowedHosts !== undefined
        ? [...new Set(nextInput.allowedHosts.map(normalizeAllowedHost).filter(Boolean))]
        : this.config.allowedHosts;
    const next: NetworkConfig = {
      remoteEnabled: nextInput.remoteEnabled ?? this.config.remoteEnabled,
      allowedHosts: cleanedHosts,
      demoPortStart: nextInput.demoPortStart ?? this.config.demoPortStart,
    };
    this.config = next;
    this.repos.meta.setSetting(NETWORK_CONFIG_KEY, JSON.stringify(next));
    if (prevRemote !== next.remoteEnabled && this.onRebind) {
      await this.onRebind(next);
    }
    return next;
  }
}

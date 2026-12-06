import type { OxlintConfig } from 'oxlint';

import { LINED_NAME } from './utils/constants.ts';

export const LINED_OXLINT_PLUGIN_NAME = LINED_NAME;
export const LINED_OXLINT_PLUGIN_SPECIFIER = `${LINED_NAME}/oxlint-plugin`;
export const PREFER_LINED_IMPORTS_RULE_NAME = 'prefer-lined-imports';
export const PREFER_LINED_IMPORTS_RULE = `${LINED_OXLINT_PLUGIN_NAME}/${PREFER_LINED_IMPORTS_RULE_NAME}`;

type JsPluginEntry = NonNullable<OxlintConfig['jsPlugins']>[number];

function hasVitePlusPlugin(entry: JsPluginEntry): boolean {
  if (typeof entry === 'string') {
    return entry === LINED_OXLINT_PLUGIN_SPECIFIER;
  }

  return entry.specifier === LINED_OXLINT_PLUGIN_SPECIFIER;
}

function isRuleRecord(
  value: OxlintConfig['rules'] | undefined,
): value is NonNullable<OxlintConfig['rules']> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function ensureVitePlusImportRuleDefaults<
  T extends Pick<OxlintConfig, 'jsPlugins' | 'rules'>,
>(config: T): T {
  const jsPlugins = Array.isArray(config.jsPlugins) ? [...config.jsPlugins] : [];
  if (!jsPlugins.some(hasVitePlusPlugin)) {
    jsPlugins.push({
      name: LINED_OXLINT_PLUGIN_NAME,
      specifier: LINED_OXLINT_PLUGIN_SPECIFIER,
    });
  }

  const rules = isRuleRecord(config.rules) ? { ...config.rules } : {};
  if (!(PREFER_LINED_IMPORTS_RULE in rules)) {
    rules[PREFER_LINED_IMPORTS_RULE] = 'error';
  }

  return {
    ...config,
    jsPlugins,
    rules,
  };
}

export function createDefaultVitePlusLintConfig(options?: {
  includeTypeAwareDefaults?: boolean;
}): Pick<OxlintConfig, 'jsPlugins' | 'options' | 'rules'> {
  const config: Pick<OxlintConfig, 'jsPlugins' | 'options' | 'rules'> =
    ensureVitePlusImportRuleDefaults({});
  if (options?.includeTypeAwareDefaults) {
    config.options = {
      typeAware: true,
      typeCheck: true,
    };
  }
  return config;
}

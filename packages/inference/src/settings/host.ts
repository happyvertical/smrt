/**
 * The server wiring every host of `InferenceSettingsPanel` needs, free of any
 * web framework: the secret store (sealed under the runtime's master key),
 * the user resolver stored API keys are written through and read from, its
 * registration for inference calls, and the settings service with the
 * authorizer that gates its writes.
 *
 * A SvelteKit template app and the app shell both build their host from this,
 * so a key saved on the Inference page is the key the process's inference
 * calls (including the shell's assistant) use, with no restart.
 */
import {
  type SmrtClassOptions,
  setInferenceResolver,
} from '@happyvertical/smrt-core';
import {
  type SecretMasterKeyProvider,
  SecretService,
} from '@happyvertical/smrt-secrets';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type ChatGPTPlanResolverOptions,
  createChatGPTPlanResolver,
} from '../chatgpt/resolver.js';
import {
  type InferenceTranslate,
  knownInferenceText,
  translateInferenceText,
} from '../i18n/presentation.js';
import { guardInferenceEndpoints } from '../provider-settings/endpoints.js';
import { createInferenceResolver } from '../register.js';
import {
  createUserInferenceResolver,
  type InferenceSecretStore,
  registerUserInferenceResolver,
  type UserInferenceResolver,
} from '../resolver.js';
import type { InferenceOverrideAuthorizer } from './override-service.js';
import { createInferenceOverrideResolver } from './resolver.js';
import { InferenceSettingsService } from './settings-service.js';

/** What {@link createInferenceSettingsHost} needs from the host app. */
export interface InferenceSettingsHostOptions {
  /** The application database (resolved on first use). */
  database: () => Promise<DatabaseInterface>;
  /**
   * The application master key for the secret store. `SMRT_SECRET_MASTER_KEY`
   * wins where it is set; a local runtime supplies `secretMasterKey()` here
   * (null off the local profile).
   */
  masterKeyProvider?: SecretMasterKeyProvider;
  /** Database options of the `InferenceOverride` collection. */
  overrides: () => SmrtClassOptions;
  /**
   * Sign in with ChatGPT (an opt-in billing path, never a fallback): the
   * connection, and which calls ask for it. Composed OUTSIDE the user
   * resolver by {@link InferenceSettingsHost.install}.
   */
  chatgptPlan?: Omit<ChatGPTPlanResolverOptions, 'fallback'>;
  /**
   * Whether this session is the deployment's operator, who may write
   * application-scope settings (they apply to every tenant). Only `true`
   * allows; absent, application scope is read-only for everyone. Never answer
   * from a permission a tenant role can hold: a single-owner local app is the
   * usual case that returns `true`.
   */
  applicationScope?: (
    session: InferenceSettingsSession,
  ) => boolean | Promise<boolean>;
}

/** The principal of a settings request. */
export interface InferenceSettingsSession {
  tenantId: string;
  /** Verified server-side session, when the application checks installation authority. */
  sessionId?: string;
  /** Whether the session holds `permission` (the host's own check). */
  can(permission: string): boolean;
}

export interface InferenceSettingsHost {
  /** The secret store; built on first use, retried after a failure. */
  secrets(): Promise<SecretService>;
  /**
   * The resolver stored API keys are written through and read from: the
   * signed-in user's key, then the tenant's, then the stored tier bindings,
   * then config.
   */
  userResolver(): UserInferenceResolver;
  /**
   * Register {@link userResolver} for every inference call in this process
   * (the chain validation stays outermost). For recipe settings, pass the
   * operator's endpoint policy so stored provider bindings are checked at use.
   */
  install(recipeEndpoints?: {
    allowedBaseUrls?: readonly string[];
    hostedBaseUrls?: readonly string[];
  }): UserInferenceResolver;
  /**
   * Settings reads, plus writes for a session holding `permission`: tenant
   * scope only for the session's own tenant, application scope only when
   * {@link InferenceSettingsHostOptions.applicationScope} also answers `true`.
   */
  settingsService(
    session: InferenceSettingsSession,
    permission: string,
  ): Promise<InferenceSettingsService>;
}

/** Build the host. Nothing touches the database until first use. */
export function createInferenceSettingsHost(
  options: InferenceSettingsHostOptions,
): InferenceSettingsHost {
  let secretService: Promise<SecretService> | undefined;
  const secrets = (): Promise<SecretService> => {
    secretService ??= (async () =>
      SecretService.create({
        db: await options.database(),
        ...(options.masterKeyProvider
          ? { masterKeyProvider: options.masterKeyProvider }
          : {}),
      }))().catch((cause: unknown) => {
      secretService = undefined;
      throw cause;
    });
    return secretService;
  };

  const lazySecrets: InferenceSecretStore = {
    retrieve: async (name) => (await secrets()).retrieve(name),
    store: async (name, value, storeOptions) =>
      (await secrets()).store(name, value, storeOptions),
    delete: async (name) => (await secrets()).delete(name),
  };

  let resolver: UserInferenceResolver | undefined;
  const userResolver = (): UserInferenceResolver => {
    resolver ??= createUserInferenceResolver({
      secrets: lazySecrets,
      fallback: createInferenceOverrideResolver({ db: options.overrides }),
    });
    return resolver;
  };

  return {
    secrets,
    userResolver,
    install: (recipeEndpoints) => {
      const user = userResolver();
      const fallback = recipeEndpoints
        ? guardInferenceEndpoints(user, recipeEndpoints.allowedBaseUrls, {
            hostedBaseUrls: recipeEndpoints.hostedBaseUrls,
          })
        : user;
      if (!options.chatgptPlan) {
        registerUserInferenceResolver(fallback);
      } else {
        setInferenceResolver(
          createInferenceResolver(
            createChatGPTPlanResolver({ ...options.chatgptPlan, fallback }),
          ),
        );
      }
      return user;
    },
    settingsService(session, permission) {
      const authorize: InferenceOverrideAuthorizer = async (request) => {
        if (!session.can(permission)) return false;
        if (request.scopeType === 'tenant')
          return request.scopeId === session.tenantId;
        return (await options.applicationScope?.(session)) === true;
      };
      return InferenceSettingsService.create(options.overrides(), {
        authorize,
      });
    },
  };
}

/**
 * A `{ status, error }` for a failed settings write. The message names no key
 * or secret: authorization failures get a fixed sentence, anything else its
 * own message (key-origin errors never echo the key).
 */
export function inferenceSettingsFailure(
  cause: unknown,
  translate?: InferenceTranslate,
): {
  status: number;
  error: string;
} {
  const named = cause as { name?: string; status?: number };
  if (named?.name === 'InferenceOverrideAuthorizationError') {
    return {
      status: 403,
      error: knownInferenceText(
        'You are not allowed to change this setting.',
        translate,
      ),
    };
  }
  const structured = cause as {
    name?: string;
    issues?: Array<{ path: string; message: string }>;
  };
  if (
    translate &&
    structured?.name === 'InferenceSettingsConfigError' &&
    Array.isArray(structured.issues)
  ) {
    return {
      status: 400,
      error: knownInferenceText(
        `Inference binding refused: ${structured.issues.map((issue) => `${issue.path}: ${translateInferenceText(issue.message, translate, issue)}`).join('; ')}`,
        translate,
      ),
    };
  }
  return {
    status: typeof named?.status === 'number' ? named.status : 400,
    error:
      cause instanceof Error
        ? translateInferenceText(cause.message, translate, cause)
        : knownInferenceText('The change was refused.', translate),
  };
}

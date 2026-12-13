import type { SupportOperationName } from '@happyvertical/smrt-product-kit/support/operations';
import type {
  SubmitSupportInput,
  SupportApi,
} from '@happyvertical/smrt-product-kit/svelte';

/** The support operations over the same client the screen uses. */
export function supportOperationCall(api: SupportApi) {
  return async (
    name: SupportOperationName,
    input: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> => {
    switch (name) {
      case 'status':
        return { ...(await api.status()) };
      case 'list':
        return { ...(await api.list(input)) };
      case 'get':
        return { ...(await api.get(String(input.submissionId))) };
      case 'report':
        return {
          ...(await api.submit(input as unknown as SubmitSupportInput)),
        };
      case 'reply':
        return {
          ...(await api.reply(
            String(input.submissionId),
            String(input.body),
            input.messageId as string | undefined,
          )),
        };
    }
  };
}

const eventIsTrustedGetter =
  typeof Event === 'undefined'
    ? undefined
    : Object.getOwnPropertyDescriptor(Event.prototype, 'isTrusted')?.get;
const eventPhaseGetter =
  typeof Event === 'undefined'
    ? undefined
    : Object.getOwnPropertyDescriptor(Event.prototype, 'eventPhase')?.get;

/**
 * What the browser itself says about an event, or `undefined` for a plain
 * object or an event whose `isTrusted` or `eventPhase` a script replaced.
 */
export function nativeEventState(
  event: Event,
): { isTrusted: boolean; eventPhase: number } | undefined {
  const ownIsTrusted = Object.getOwnPropertyDescriptor(event, 'isTrusted');
  if (
    !eventPhaseGetter ||
    Object.hasOwn(event, 'eventPhase') ||
    (eventIsTrustedGetter && ownIsTrusted) ||
    (!eventIsTrustedGetter &&
      (!ownIsTrusted || ownIsTrusted.configurable || ownIsTrusted.writable))
  ) {
    return undefined;
  }
  try {
    return {
      isTrusted: eventIsTrustedGetter
        ? Boolean(eventIsTrustedGetter.call(event))
        : Boolean(
            ownIsTrusted && 'get' in ownIsTrusted
              ? ownIsTrusted.get?.call(event)
              : ownIsTrusted?.value,
          ),
      eventPhase: Number(eventPhaseGetter.call(event)),
    };
  } catch {
    // Native prototype getters reject plain objects and incompatible receivers.
    return undefined;
  }
}

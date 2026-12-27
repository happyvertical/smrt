import type {
  SmrtCollection,
  SmrtCreateInput,
  SmrtObject,
} from '@happyvertical/smrt-core';

// Map homomorphically so the inherited input retains its named fields,
// optional modifiers, and index signature.
type WithCreateFields<Input, Fields> = {
  [Field in keyof Input]: Field extends keyof Fields
    ? Fields[Field]
    : Input[Field];
};

export type CollectionCreateArguments<Model extends SmrtObject, Fields> = [
  options: WithCreateFields<SmrtCreateInput<Model>, Required<Fields>>,
  context?: Parameters<SmrtCollection<Model>['create']>[1],
];

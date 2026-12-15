// Optional defaults for a local checkout. NovaDesk does not expose custom Agent
// controls yet; edit these values here when installing the plugin from a folder.
// "auto": choose from NovaDesk's current catalog; "none": disable an auxiliary.
export const policy = {
  reasoningEffort: "auto",
  imageUnderstandingModel: "auto",
  validationModel: "auto",
  toolModel: "auto",
};

/** A model as NovaDesk's catalog lists it. */
export interface Model {
  id: string;
  name: string;
  provider: string;
  efforts: string[];
  nativeEndpoints: string[];
}

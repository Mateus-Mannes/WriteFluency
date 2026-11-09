export * from './propositions.service';
import { PropositionsService } from './propositions.service';
export * from './propositions.serviceInterface';
export * from './textComparisons.service';
import { TextComparisonsService } from './textComparisons.service';
export * from './textComparisons.serviceInterface';
export const APIS = [PropositionsService, TextComparisonsService];

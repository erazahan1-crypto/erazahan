import { handleLocalizedDreamAnswer, type LocalizedDreamAnswerContext } from '../../_lib/localized-dream-answer.ts';

export const onRequestGet = (context: LocalizedDreamAnswerContext): Promise<Response> =>
  handleLocalizedDreamAnswer(context, 'ru');

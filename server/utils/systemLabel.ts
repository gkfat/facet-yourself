import { findAssessmentBySystem } from '../../shared/assessments';

/** The Chinese names of the systems that are not self-assessments; an assessment is named by its own title. */
const SYSTEM_NAMES: Record<string, string> = {
    ZODIAC: '星座',
    BLOOD: '血型',
    MBTI: 'MBTI',
    NUMEROLOGY: '生命靈數',
    MAYA_KIN: 'Maya Kin',
    BAZI: '八字',
    ZIWEI: '紫微斗數',
    HUMAN_DESIGN: '人類圖',
};

/** What the back office calls a system: never the raw id, which is for programs. */
export function systemLabel(system: string): string {
    return SYSTEM_NAMES[system] ?? findAssessmentBySystem(system)?.title ?? system;
}

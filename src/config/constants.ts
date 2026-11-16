/** Константы из docs/pda/05-constants.md. Домен берёт пороги только отсюда (S-8); значение меняется вместе с карточкой константы. */

/** C-1, рабочие дни без галочки до `BLOCKED`. Суббота и воскресенье не считаются. */
export const STALE_DAYS = 2;
/** C-22, дни недели, которые порог застоя пропускает: 0 — воскресенье, 6 — суббота. */
export const STALE_SKIP_WEEKDAYS = [0, 6] as const;
/** C-23, дней в неделе. */
export const DAYS_PER_WEEK = 7;
/** C-24, 1970-01-01 — четверг. Сдвиг номера дня от эпохи к дню недели. */
export const UNIX_EPOCH_WEEKDAY = 4;
/** C-26, понедельник. С него начинается окно недельного отчёта. */
export const WEEKDAY_MONDAY = 1;
/** C-27, пятница. Последний день окна недели, понедельник–пятница. */
export const WEEKDAY_FRIDAY = 5;
/** C-56, суббота. В этот день командный отчёт — карточка недели, на сутки позже пятницы. */
export const WEEKDAY_SATURDAY = 6;
/** C-3, названий в строке отчёта. */
export const REPORT_LIST_LIMIT = 5;
/** C-4, задач в строке «Дальше». */
export const REPORT_NEXT_TASKS = 3;
/** C-7 */
export const DEFAULT_PRIORITY = 'normal';
/** C-8, символов в rich message. */
export const RICH_MESSAGE_MAX_CHARS = 32768;
/** C-9, блоков в rich message. */
export const RICH_MESSAGE_MAX_BLOCKS = 500;
/** C-10, минуты между прогонами сверки зеркала. */
export const RECONCILE_INTERVAL = 15;
/** C-11, дни коммитов в зеркале. */
export const COMMITS_TAIL_DAYS = 7;

/** Окно «7 дн.»: насколько изменилось число открытых issues. */
export const BACKLOG_TAIL_DAYS = 7;
/** C-12, проценты оставшегося лимита GitHub App: ниже — дневная сводка. */
export const GITHUB_RATE_FLOOR = 20;
/** C-13, во сколько интервалов сверки укладывается свежий факт зеркала. */
export const MIRROR_LAG_INTERVALS = 2;
/** C-14, минут в часе: сдвиг хранится целыми часами. */
export const MINUTES_PER_HOUR = 60;
/** C-15, часов в сутках. Обёртка сдвига не переходит через них. */
export const HOURS_PER_DAY = 24;
/** C-16, самый западный сдвиг, часы к западу от UTC. */
export const UTC_OFFSET_WEST_HOURS = 12;
/** C-17, самый восточный сдвиг, часы к востоку от UTC. */
export const UTC_OFFSET_EAST_HOURS = 14;
/** C-18, клеток в полоске доли на канвасе. */
export const CANVAS_SHARE_CELLS = 10;
/** C-19, ширина картинки канваса, пиксели. */
export const CANVAS_PICTURE_WIDTH = 1080;
/** C-20, потолок высоты картинки канваса, пиксели. */
export const CANVAS_PICTURE_MAX_HEIGHT = 1440;
/** C-21, миллисекунды между пересборками картинки канваса. */
export const CANVAS_PICTURE_INTERVAL_MS = 120_000;
/** C-30, кастомный эмодзи отметки «в работе». */
export const CANVAS_MARK_IN_PROGRESS = '5458751404258669963';
/** C-31, кастомный эмодзи отметки блокера. */
export const CANVAS_MARK_BLOCKED = '5461149104111397514';
/** C-32, кастомный эмодзи отметки «на подтверждении». */
export const CANVAS_MARK_REVIEW = '5458594822635957160';
/** C-33, кастомный эмодзи отметки плана. */
export const CANVAS_MARK_PLANNED = '5465509831651665498';
/** C-34, кольцо второго календарного дня задачи в работе. */
export const CANVAS_MARK_SECOND_DAY = '5458630762922291087';
/** C-35, кольцо третьего календарного дня задачи в работе. */
export const CANVAS_MARK_THIRD_DAY = '5458697279080803340';
/** C-36, кольцо четвёртого календарного дня задачи в работе. */
export const CANVAS_MARK_FOURTH_DAY = '5458433911686212045';
/** C-37, кольцо пятого и следующих календарных дней задачи в работе. */
export const CANVAS_MARK_FIFTH_DAY = '5456316316715624825';
/** C-38, иконка «в план»: жёлтая стрелка вниз к пунктиру. */
export const CANVAS_ACTION_PLAN = '5458918907983208783';
/** C-39, иконка «вернуть»: синяя стрелка назад. */
export const CANVAS_ACTION_RETURN = '5458788233603229228';
/** C-40, первый час столбцов и штрихов суточного отчёта, в таймзоне чата. */
export const REPORT_DAY_FIRST_HOUR = 9;
/** C-41, последний час столбцов и штрихов суточного отчёта, в таймзоне чата. */
export const REPORT_DAY_LAST_HOUR = 21;
/** C-42, кастомный эмодзи зелёного CI. */
export const CANVAS_CI_SUCCESS = '5463130741892228780';
/** C-43, кастомный эмодзи красного CI. */
export const CANVAS_CI_FAILURE = '5463310872820625158';
/** C-44, цифра 0 процента. Запасной знак 🔟. */
export const CANVAS_DIGIT_ZERO = '5411372580634405073';
/** C-45, цифра 1 процента. */
export const CANVAS_DIGIT_ONE = '5413585897541119832';
/** C-46, цифра 2 процента. */
export const CANVAS_DIGIT_TWO = '5411547334263744714';
/** C-47, цифра 3 процента. */
export const CANVAS_DIGIT_THREE = '5411323622302200239';
/** C-48, цифра 4 процента. */
export const CANVAS_DIGIT_FOUR = '5411221629713818389';
/** C-49, цифра 5 процента. */
export const CANVAS_DIGIT_FIVE = '5411492509006210456';
/** C-50, цифра 6 процента. */
export const CANVAS_DIGIT_SIX = '5411624424631745589';
/** C-51, цифра 7 процента. */
export const CANVAS_DIGIT_SEVEN = '5411237576927389317';
/** C-52, цифра 8 процента. */
export const CANVAS_DIGIT_EIGHT = '5411529900991490668';
/** C-53, цифра 9 процента. */
export const CANVAS_DIGIT_NINE = '5411401833656658192';
/** C-54, секунды: свежесть подписи Origin и срок JWT приложения. */
export const ORIGIN_FIVE_MINUTES_SECONDS = 300;

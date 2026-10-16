/** Константы из docs/pda/05-constants.md. Домен берёт пороги только отсюда (S-8); значение меняется вместе с карточкой константы. */

/** C-1, рабочие дни без галочки до `BLOCKED`. Суббота и воскресенье не считаются. */
export const STALE_DAYS = 3;
/** C-22, дни недели, которые порог застоя пропускает: 0 — воскресенье, 6 — суббота. */
export const STALE_SKIP_WEEKDAYS = [0, 6] as const;
/** C-23, дней в неделе. */
export const DAYS_PER_WEEK = 7;
/** C-24, 1970-01-01 — четверг. Сдвиг номера дня от эпохи к дню недели. */
export const UNIX_EPOCH_WEEKDAY = 4;
/** C-26, понедельник. С него начинается окно пятничного отчёта. */
export const WEEKDAY_MONDAY = 1;
/** C-27, пятница. В этот день командный отчёт — карточка недели. */
export const WEEKDAY_FRIDAY = 5;
/** C-2, issues в каждой части среза канваса. */
export const CANVAS_SLICE_SIZE = 5;
/** C-3, названий в строке отчёта. */
export const REPORT_LIST_LIMIT = 5;
/** C-25, названий в строке «Закрыто» карточки командного отчёта. */
export const REPORT_CLOSED_TITLES = 2;
/** C-28, названий в «Закрыто» карточки недели. */
export const REPORT_WEEK_CLOSED_TITLES = 3;
/** C-29, задач в «Дольше всех в работе». */
export const REPORT_WEEK_LONGEST = 2;
/** C-4, задач в строке «Дальше». */
export const REPORT_NEXT_TASKS = 3;
/** C-5, точек в строке динамики. */
export const DYNAMICS_POINTS = 4;
/** C-6, дни между точками динамики. */
export const DYNAMICS_STEP = 7;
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
export const CANVAS_MARK_IN_PROGRESS = '5373004602692117396';
/** C-31, кастомный эмодзи отметки блокера. */
export const CANVAS_MARK_BLOCKED = '5373077252063929387';
/** C-32, кастомный эмодзи отметки «на подтверждении». */
export const CANVAS_MARK_REVIEW = '5373012252028872428';
/** C-33, кастомный эмодзи отметки плана. */
export const CANVAS_MARK_PLANNED = '5373017625032961927';
/** C-34, кольцо второго календарного дня задачи в работе. */
export const CANVAS_MARK_SECOND_DAY = '5375390517154587559';
/** C-35, кольцо третьего календарного дня задачи в работе. */
export const CANVAS_MARK_THIRD_DAY = '5373328426046371077';
/** C-36, кольцо четвёртого календарного дня задачи в работе. */
export const CANVAS_MARK_FOURTH_DAY = '5373010370833197686';
/** C-37, кольцо пятого и следующих календарных дней задачи в работе. */
export const CANVAS_MARK_FIFTH_DAY = '5373038837876432781';
/** C-38, иконка «в план»: жёлтая стрелка вниз к пунктиру. */
export const CANVAS_ACTION_PLAN = '5372811711415890436';
/** C-39, иконка «вернуть»: синяя стрелка назад. */
export const CANVAS_ACTION_RETURN = '5372808588974664006';

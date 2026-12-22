import { markBuilt, toJson } from "./normalize.js";
import type { Ref } from "./refs.js";
import type { FlowAction, FlowComponent } from "./types.js";

/** A literal or a dynamic reference such as `$data.title`. */
export type Dyn<T> = T | Ref;
export type Text = Dyn<string>;

/** Props shared by most components. Extra props pass through, so new Meta props work today. */
interface Common {
  visible?: Dyn<boolean>;
  [prop: string]: unknown;
}

export interface DataSourceItem {
  id: string;
  title: string;
  description?: string;
  metadata?: string;
  enabled?: boolean;
  image?: string;
  altText?: string;
  color?: string;
  onSelectAction?: FlowAction;
  onUnselectAction?: FlowAction;
  [prop: string]: unknown;
}

export type DataSource = DataSourceItem[] | Ref | string;

export interface TextOptions extends Common {
  markdown?: boolean;
}

export interface BodyOptions extends TextOptions {
  fontWeight?: "bold" | "italic" | "bold_italic" | "normal";
  strikethrough?: boolean;
}

export interface InputCommon extends Common {
  label: Text;
  required?: Dyn<boolean>;
  enabled?: Dyn<boolean>;
  helperText?: Text;
  initValue?: unknown;
  errorMessage?: Text;
  labelVariant?: "large";
}

export interface TextInputOptions extends InputCommon {
  inputType?: "text" | "number" | "email" | "password" | "passcode" | "phone";
  pattern?: string;
  minChars?: Dyn<number>;
  maxChars?: Dyn<number>;
}

export interface TextAreaOptions extends InputCommon {
  maxLength?: Dyn<number>;
}

export interface SelectOptions extends Omit<InputCommon, "label"> {
  label?: Text;
  dataSource: DataSource;
  description?: Text;
  mediaSize?: "regular" | "large";
  onSelectAction?: FlowAction;
  onUnselectAction?: FlowAction;
}

export interface CheckboxOptions extends SelectOptions {
  minSelectedItems?: Dyn<number>;
  maxSelectedItems?: Dyn<number>;
}

export interface DropdownOptions extends SelectOptions {
  label: Text;
}

export interface ChipsOptions extends SelectOptions {
  label: Text;
  maxSelectedItems?: Dyn<number>;
}

export interface OptInOptions extends Common {
  label: Text;
  required?: Dyn<boolean>;
  initValue?: Dyn<boolean>;
  onClickAction?: FlowAction;
}

export interface DatePickerOptions extends InputCommon {
  minDate?: Text;
  maxDate?: Text;
  unavailableDates?: Dyn<string[]>;
  onSelectAction?: FlowAction;
}

/** A value per end of a `range` CalendarPicker: `{ startDate, endDate }`. */
export interface DateRange<T> {
  startDate?: T;
  endDate?: T;
}

export interface CalendarPickerOptions
  extends Omit<InputCommon, "label" | "required" | "helperText" | "errorMessage"> {
  label: Text | { startDate: Text; endDate: Text };
  /** In `range` mode, `{ startDate, endDate }` sets each end separately. */
  required?: Dyn<boolean> | DateRange<Dyn<boolean>>;
  helperText?: Text | DateRange<Text>;
  errorMessage?: Text | DateRange<Text>;
  mode?: "single" | "range";
  title?: Text;
  description?: Text;
  minDate?: Text;
  maxDate?: Text;
  unavailableDates?: Dyn<string[]>;
  includeDays?: Array<"Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun">;
  minDays?: Dyn<number>;
  maxDays?: Dyn<number>;
  onSelectAction?: FlowAction;
}

export interface FooterOptions extends Common {
  leftCaption?: Text;
  centerCaption?: Text;
  rightCaption?: Text;
  enabled?: Dyn<boolean>;
}

export interface ImageOptions extends Common {
  width?: number;
  height?: number;
  scaleType?: "cover" | "contain";
  aspectRatio?: number;
  altText?: Text;
}

export interface CarouselImage {
  src: Text;
  altText: Text;
}

export interface ImageCarouselOptions extends Common {
  aspectRatio?: "4:3" | "16:9";
  scaleType?: "cover" | "contain";
}

export interface NavigationItem {
  id: string;
  mainContent: { title: string; description?: string; metadata?: string };
  start?: { image: string; altText?: string };
  end?: { title?: string; description?: string; metadata?: string };
  badge?: string;
  tags?: string[];
  onClickAction?: FlowAction;
  [prop: string]: unknown;
}

export interface NavigationListOptions extends Common {
  label?: Text;
  description?: Text;
  mediaSize?: "regular" | "large";
  onClickAction?: FlowAction;
}

export interface MediaPickerOptions extends Common {
  label: Text;
  description?: Text;
  minUploadedPhotos?: Dyn<number>;
  maxUploadedPhotos?: Dyn<number>;
  minUploadedDocuments?: Dyn<number>;
  maxUploadedDocuments?: Dyn<number>;
  maxFileSizeKb?: Dyn<number>;
  photoSource?: "camera_gallery" | "camera" | "gallery";
  allowedMimeTypes?: string[];
  enabled?: Dyn<boolean>;
  errorMessage?: Text;
}

export interface FormOptions {
  initValues?: Record<string, unknown>;
  errorMessages?: Record<string, unknown>;
}

function make(type: string, props: Record<string, unknown>): FlowComponent {
  return markBuilt({ type, ...(toJson(props) as Record<string, unknown>) });
}

const textLike =
  (type: string) =>
  (text: Text, options: TextOptions = {}): FlowComponent =>
    make(type, { text, ...options });

const named =
  <O extends object>(type: string) =>
  (name: string, options: O): FlowComponent =>
    make(type, { name, ...options });

/**
 * Component builders. Props are camelCase and become Flow JSON's kebab-case:
 * `ui.textInput("email", { label: "Email", inputType: "email", helperText: "..." })`.
 */
export const ui = {
  heading: textLike("TextHeading"),
  subheading: textLike("TextSubheading"),
  /** With `markdown: true`, the text can also be an array of lines. */
  body: (text: Dyn<string | string[]>, options: BodyOptions = {}): FlowComponent =>
    make("TextBody", { text, ...options }),
  /** With `markdown: true`, the text can also be an array of lines. */
  caption: (text: Dyn<string | string[]>, options: BodyOptions = {}): FlowComponent =>
    make("TextCaption", { text, ...options }),
  /** Markdown content (Flow JSON 5.1+). Arrays are joined line by line by WhatsApp. */
  richText: (text: Dyn<string | string[]>, options: Common = {}): FlowComponent =>
    make("RichText", { text, ...options }),

  textInput: named<TextInputOptions>("TextInput"),
  textArea: named<TextAreaOptions>("TextArea"),
  checkboxGroup: named<CheckboxOptions>("CheckboxGroup"),
  radioButtons: named<SelectOptions>("RadioButtonsGroup"),
  dropdown: named<DropdownOptions>("Dropdown"),
  /** Selectable chips (Flow JSON 6.3+). */
  chips: named<ChipsOptions>("ChipsSelector"),
  optIn: named<OptInOptions>("OptIn"),
  datePicker: named<DatePickerOptions>("DatePicker"),
  /** A full calendar, optionally for date ranges (Flow JSON 6.1+). */
  calendarPicker: named<CalendarPickerOptions>("CalendarPicker"),
  /** Photo upload (Flow JSON 4.0+). Send it top-level in a `dataExchange` or `complete` payload. */
  photoPicker: named<MediaPickerOptions>("PhotoPicker"),
  /** Document upload (Flow JSON 4.0+). Send it top-level in a `dataExchange` or `complete` payload. */
  documentPicker: named<MediaPickerOptions>("DocumentPicker"),

  footer: (label: Text, onClickAction: FlowAction, options: FooterOptions = {}): FlowComponent =>
    make("Footer", { label, onClickAction, ...options }),
  embeddedLink: (text: Text, onClickAction: FlowAction, options: Common = {}): FlowComponent =>
    make("EmbeddedLink", { text, onClickAction, ...options }),
  image: (src: Text, options: ImageOptions = {}): FlowComponent =>
    make("Image", { src, ...options }),
  /** Up to 3 swipeable images (Flow JSON 7.1+). */
  imageCarousel: (images: CarouselImage[], options: ImageCarouselOptions = {}): FlowComponent =>
    make("ImageCarousel", { images, ...options }),
  /** A tappable menu that fills a screen on its own (Flow JSON 6.2+). */
  navigationList: (
    name: string,
    listItems: Dyn<NavigationItem[]>,
    options: NavigationListOptions = {},
  ): FlowComponent => make("NavigationList", { name, listItems, ...options }),

  /** Groups inputs. Optional from Flow JSON 4.0; earlier versions require every input in a Form. */
  form: (name: string, children: FlowComponent[], options: FormOptions = {}): FlowComponent =>
    make("Form", { name, children, ...options }),
  /** Conditional rendering (Flow JSON 4.0+): `ui.if(\`${$form.age} > 17\`, [...], [...])`. */
  if: (condition: Text, then: FlowComponent[], otherwise?: FlowComponent[]): FlowComponent =>
    make("If", { condition, then, else: otherwise }),
  /** Renders the case matching `value` (Flow JSON 4.0+). */
  switch: (value: Text, cases: Record<string, FlowComponent[]>): FlowComponent =>
    make("Switch", { value, cases }),
} as const;

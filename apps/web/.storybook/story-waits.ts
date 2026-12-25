import { configure } from "storybook/test";
import { storyWait } from "./story-limits";

configure({ asyncUtilTimeout: storyWait });

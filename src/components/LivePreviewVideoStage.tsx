import type { ComponentProps } from "react";
import { VideoStage } from "./VideoStage";

type Props = ComponentProps<typeof VideoStage> & { active: boolean };

export function LivePreviewVideoStage({ active, ...props }: Props) {
  return active ? <VideoStage {...props} /> : null;
}

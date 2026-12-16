#import <CoreAudio/AudioHardware.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <dispatch/dispatch.h>
#import <Foundation/Foundation.h>
#import <math.h>

typedef struct {
  AudioStreamBasicDescription format;
  UInt64 buffers;
  double maxRms;
} ProbeState;

static NSString *Key(const char *value) {
  return [NSString stringWithUTF8String:value];
}

static NSString *StatusString(OSStatus status) {
  if (status == noErr) {
    return @"noErr";
  }

  char text[5] = {0};
  text[0] = (char)((status >> 24) & 0xff);
  text[1] = (char)((status >> 16) & 0xff);
  text[2] = (char)((status >> 8) & 0xff);
  text[3] = (char)(status & 0xff);

  for (int index = 0; index < 4; index += 1) {
    if (text[index] < 32 || text[index] > 126) {
      return [NSString stringWithFormat:@"%d", status];
    }
  }

  return [NSString stringWithUTF8String:text];
}

static BOOL ReadObjectString(
    AudioObjectID objectID,
    AudioObjectPropertySelector selector,
    NSString **value) {
  AudioObjectPropertyAddress address = {
    selector,
    kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyElementMain,
  };
  CFStringRef stringValue = NULL;
  UInt32 size = sizeof(CFStringRef);
  OSStatus status = AudioObjectGetPropertyData(
      objectID,
      &address,
      0,
      NULL,
      &size,
      &stringValue);

  if (status != noErr || stringValue == NULL) {
    fprintf(stderr, "read-string-error=%s\n", StatusString(status).UTF8String);
    return NO;
  }

  *value = CFBridgingRelease(stringValue);
  return YES;
}

static BOOL GetDefaultSystemOutput(
    AudioDeviceID *deviceID,
    NSString **deviceUID) {
  AudioObjectPropertyAddress address = {
    kAudioHardwarePropertyDefaultSystemOutputDevice,
    kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyElementMain,
  };
  UInt32 size = sizeof(AudioDeviceID);
  OSStatus status = AudioObjectGetPropertyData(
      kAudioObjectSystemObject,
      &address,
      0,
      NULL,
      &size,
      deviceID);

  if (status != noErr || *deviceID == kAudioObjectUnknown) {
    fprintf(
        stderr,
        "default-output-error=%s\n",
        StatusString(status).UTF8String);
    return NO;
  }

  return ReadObjectString(*deviceID, kAudioDevicePropertyDeviceUID, deviceUID);
}

static double RmsFromFloatBuffer(const AudioBufferList *inputData) {
  if (inputData == NULL) {
    return 0;
  }

  double sum = 0;
  UInt64 samples = 0;

  for (UInt32 index = 0; index < inputData->mNumberBuffers; index += 1) {
    const AudioBuffer buffer = inputData->mBuffers[index];
    const UInt32 count = buffer.mDataByteSize / sizeof(Float32);
    const Float32 *values = (const Float32 *)buffer.mData;

    if (values == NULL) {
      continue;
    }

    for (UInt32 sample = 0; sample < count; sample += 1) {
      const double value = values[sample];
      sum += value * value;
    }
    samples += count;
  }

  return samples > 0 ? sqrt(sum / (double)samples) : 0;
}

static void UpdateProbeState(
    ProbeState *state,
    const AudioBufferList *inputData) {
  const AudioFormatFlags flags = state->format.mFormatFlags;
  const Boolean isFloat = (flags & kAudioFormatFlagIsFloat) != 0;
  const Boolean is32Bit = state->format.mBitsPerChannel == 32;

  state->buffers += 1;

  if (isFloat && is32Bit) {
    const double rms = RmsFromFloatBuffer(inputData);
    if (rms > state->maxRms) {
      state->maxRms = rms;
    }
  }
}

static BOOL GetTapFormat(
    AudioObjectID tapID,
    AudioStreamBasicDescription *format) {
  AudioObjectPropertyAddress address = {
    kAudioTapPropertyFormat,
    kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyElementMain,
  };
  UInt32 size = sizeof(AudioStreamBasicDescription);
  OSStatus status = AudioObjectGetPropertyData(
      tapID,
      &address,
      0,
      NULL,
      &size,
      format);

  if (status != noErr) {
    fprintf(stderr, "tap-format-error=%s\n", StatusString(status).UTF8String);
    return NO;
  }

  return YES;
}

int main(void) {
  @autoreleasepool {
    setbuf(stdout, NULL);
    setbuf(stderr, NULL);

    fprintf(stderr, "step=default-output\n");
    AudioDeviceID outputID = kAudioObjectUnknown;
    NSString *outputUID = nil;
    if (!GetDefaultSystemOutput(&outputID, &outputUID)) {
      return 1;
    }
    fprintf(
        stderr,
        "default-output-id=%u uid=%s\n",
        outputID,
        outputUID.UTF8String);

    fprintf(stderr, "step=create-tap\n");
    CATapDescription *tapDescription =
        [[CATapDescription alloc] initStereoGlobalTapButExcludeProcesses:@[]];
    tapDescription.name = @"VJ Engine Native Audio Probe";
    tapDescription.privateTap = YES;
    tapDescription.muteBehavior = CATapUnmuted;

    AudioObjectID tapID = kAudioObjectUnknown;
    OSStatus status = AudioHardwareCreateProcessTap(tapDescription, &tapID);
    if (status != noErr) {
      fprintf(
          stderr,
          "create-tap-error=%s\n",
          StatusString(status).UTF8String);
      return 1;
    }

    fprintf(stderr, "step=create-aggregate\n");
    NSString *aggregateUID =
        [@"de.vossmedien.vjengine.tap-probe."
         stringByAppendingString:NSUUID.UUID.UUIDString];
    NSDictionary *tap = @{
      Key(kAudioSubTapUIDKey): tapDescription.UUID.UUIDString,
      Key(kAudioSubTapDriftCompensationKey): @YES,
    };
    NSDictionary *aggregate = @{
      Key(kAudioAggregateDeviceNameKey): @"VJ Engine Native Audio Probe",
      Key(kAudioAggregateDeviceUIDKey): aggregateUID,
      Key(kAudioAggregateDeviceMainSubDeviceKey): outputUID,
      Key(kAudioAggregateDeviceIsPrivateKey): @YES,
      Key(kAudioAggregateDeviceIsStackedKey): @NO,
      Key(kAudioAggregateDeviceTapAutoStartKey): @YES,
      Key(kAudioAggregateDeviceSubDeviceListKey): @[
        @{
          Key(kAudioSubDeviceUIDKey): outputUID,
        },
      ],
      Key(kAudioAggregateDeviceTapListKey): @[ tap ],
    };

    AudioObjectID aggregateID = kAudioObjectUnknown;
    status = AudioHardwareCreateAggregateDevice(
        (__bridge CFDictionaryRef)aggregate,
        &aggregateID);
    if (status != noErr) {
      fprintf(
          stderr,
          "create-aggregate-error=%s\n",
          StatusString(status).UTF8String);
      AudioHardwareDestroyProcessTap(tapID);
      return 1;
    }

    fprintf(stderr, "step=get-format\n");
    ProbeState *state = calloc(1, sizeof(ProbeState));
    if (state == NULL) {
      fprintf(stderr, "allocation-error\n");
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      return 1;
    }

    if (!GetTapFormat(tapID, &state->format)) {
      free(state);
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      return 1;
    }

    usleep(250000);

    fprintf(stderr, "step=create-io\n");
    AudioDeviceIOProcID ioProcID = NULL;
    dispatch_queue_t queue =
        dispatch_queue_create("de.vossmedien.vjengine.tap-probe", NULL);
    status = AudioDeviceCreateIOProcIDWithBlock(
        &ioProcID,
        aggregateID,
        queue,
        ^(
            const AudioTimeStamp *inNow,
            const AudioBufferList *inInputData,
            const AudioTimeStamp *inInputTime,
            AudioBufferList *outOutputData,
            const AudioTimeStamp *inOutputTime) {
          (void)inNow;
          (void)inInputTime;
          (void)outOutputData;
          (void)inOutputTime;
          UpdateProbeState(state, inInputData);
        });
    if (status != noErr) {
      fprintf(stderr, "create-io-error=%s\n", StatusString(status).UTF8String);
      free(state);
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      return 1;
    }

    fprintf(stderr, "step=start\n");
    status = AudioDeviceStart(aggregateID, ioProcID);
    if (status != noErr) {
      fprintf(stderr, "start-error=%s\n", StatusString(status).UTF8String);
      free(state);
      AudioDeviceDestroyIOProcID(aggregateID, ioProcID);
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      return 1;
    }

    fprintf(stderr, "step=running\n");
    [[NSRunLoop currentRunLoop]
        runUntilDate:[NSDate dateWithTimeIntervalSinceNow:8.0]];

    fprintf(stderr, "step=cleanup\n");
    AudioDeviceStop(aggregateID, ioProcID);
    AudioDeviceDestroyIOProcID(aggregateID, ioProcID);
    AudioHardwareDestroyAggregateDevice(aggregateID);
    AudioHardwareDestroyProcessTap(tapID);

    printf(
        "buffers=%llu maxRms=%.8f sampleRate=%.0f channels=%u flags=%u\n",
        state->buffers,
        state->maxRms,
        state->format.mSampleRate,
        state->format.mChannelsPerFrame,
        state->format.mFormatFlags);
    free(state);
  }

  return 0;
}

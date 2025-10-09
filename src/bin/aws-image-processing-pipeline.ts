#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { ImageProcessingStack } from '../lib/stacks/image-processing-stack';

const app = new cdk.App();

new ImageProcessingStack(app, 'ImageProcessingStack', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
});

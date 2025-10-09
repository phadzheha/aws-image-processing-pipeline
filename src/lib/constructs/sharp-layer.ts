import * as lambda from 'aws-cdk-lib/aws-lambda'
import { Construct } from 'constructs'

export interface SharpLambdaLayerProps {
  description?: string
  layerVersionName?: string
}

export class SharpLambdaLayer extends lambda.LayerVersion {
  constructor(scope: Construct, id: string, props?: SharpLambdaLayerProps) {
    super(scope, id, {
      code: lambda.Code.fromAsset(__dirname, {
        bundling: {
          image: lambda.Runtime.NODEJS_22_X.bundlingImage,
          command: [
            'bash',
            '-c',
            [
              'cd /',
              'mkdir sharp-layer && cd /sharp-layer',
              'npm install sharp',
              'cd /',
              'mkdir -p nodejs/node_modules',
              'cp -r /sharp-layer/node_modules nodejs/',
              'cp -r nodejs /asset-output/'
            ].join(' && ')
          ],
          user: 'root'
        }
      }),
      compatibleArchitectures: [lambda.Architecture.ARM_64],
      compatibleRuntimes: [lambda.Runtime.NODEJS_22_X],
      description: props?.description || 'A Lambda Layer with sharp for image processing',
      layerVersionName: props?.layerVersionName
    })
  }
}

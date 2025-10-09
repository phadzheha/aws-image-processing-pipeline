import * as cdk from 'aws-cdk-lib'
import { Construct } from 'constructs'
import * as s3 from 'aws-cdk-lib/aws-s3'
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb'
import * as sqs from 'aws-cdk-lib/aws-sqs'
import * as lambda from 'aws-cdk-lib/aws-lambda'
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs'
import * as apigateway from 'aws-cdk-lib/aws-apigateway'
import * as s3n from 'aws-cdk-lib/aws-s3-notifications'
import * as eventsources from 'aws-cdk-lib/aws-lambda-event-sources'
import * as path from 'path'
import { SharpLambdaLayer } from '../constructs/sharp-layer'

export class ImageProcessingStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props)

    // === INFRASTRUCTURE RESOURCES ===

    // S3 Bucket for original uploaded images
    const sourceBucket = new s3.Bucket(this, 'SourceImagesBucket', {
      bucketName: `image-processing-source-${cdk.Aws.ACCOUNT_ID}-${cdk.Aws.REGION}`,
      versioned: false,
      publicReadAccess: false,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.DESTROY, // For development - change to RETAIN for production
      autoDeleteObjects: true // For development - remove for production
    })

    // S3 Bucket for processed images
    const processedBucket = new s3.Bucket(this, 'ProcessedImagesBucket', {
      bucketName: `image-processing-processed-${cdk.Aws.ACCOUNT_ID}-${cdk.Aws.REGION}`,
      versioned: false,
      publicReadAccess: false,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true
    })

    // DynamoDB Table for image metadata
    const imagesTable = new dynamodb.Table(this, 'ImagesTable', {
      tableName: 'Images',
      partitionKey: {
        name: 'ImageId',
        type: dynamodb.AttributeType.STRING
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY // For development
    })

    // DynamoDB Table for processing status
    const processingStatusTable = new dynamodb.Table(this, 'ProcessingStatusTable', {
      tableName: 'ProcessingStatus',
      partitionKey: {
        name: 'ImageId',
        type: dynamodb.AttributeType.STRING
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY
    })

    // Dead Letter Queue for failed processing
    const processingDeadLetterQueue = new sqs.Queue(this, 'ProcessingDeadLetterQueue', {
      queueName: 'image-processing-dlq',
      retentionPeriod: cdk.Duration.days(14)
    })

    // SQS Queue for image processing jobs
    const processingQueue = new sqs.Queue(this, 'ProcessingQueue', {
      queueName: 'image-processing-queue',
      visibilityTimeout: cdk.Duration.minutes(5), // Should be >= Lambda timeout
      deadLetterQueue: {
        queue: processingDeadLetterQueue,
        maxReceiveCount: 3
      }
    })

    // === LAMBDA LAYER ===

    // Create Sharp Lambda Layer for image processing
    const sharpLayer = new SharpLambdaLayer(this, 'SharpLambdaLayer', {
      description: 'Sharp library for image processing in Lambda',
      layerVersionName: `sharp-layer-${this.stackName}`
    })

    // === LAMBDA FUNCTIONS ===

    // Lambda #1: Generate presigned URL for S3 upload
    const generatePresignedUrlLambda = new nodejs.NodejsFunction(this, 'GeneratePresignedUrlLambda', {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'handler',
      entry: path.join(__dirname, '../../lambda-functions/generate-presigned-url/index.ts'),
      environment: {
        SOURCE_BUCKET_NAME: sourceBucket.bucketName,
        IMAGES_TABLE_NAME: imagesTable.tableName,
        PROCESSING_STATUS_TABLE_NAME: processingStatusTable.tableName
      },
      timeout: cdk.Duration.seconds(30)
    })

    // Lambda #2: Handle S3 upload events
    const handleS3EventsLambda = new nodejs.NodejsFunction(this, 'HandleS3EventsLambda', {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'handler',
      entry: path.join(__dirname, '../../lambda-functions/handle-s3-events/index.ts'),
      environment: {
        IMAGES_TABLE_NAME: imagesTable.tableName,
        PROCESSING_STATUS_TABLE_NAME: processingStatusTable.tableName,
        PROCESSING_QUEUE_URL: processingQueue.queueUrl
      },
      timeout: cdk.Duration.seconds(30)
    })

    // Lambda #3: Process images from SQS queue
    const processImageLambda = new nodejs.NodejsFunction(this, 'ProcessImageLambda', {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'handler',
      entry: path.join(__dirname, '../../lambda-functions/process-image/index.ts'),
      environment: {
        SOURCE_BUCKET_NAME: sourceBucket.bucketName,
        PROCESSED_BUCKET_NAME: processedBucket.bucketName,
        IMAGES_TABLE_NAME: imagesTable.tableName,
        PROCESSING_STATUS_TABLE_NAME: processingStatusTable.tableName
      },
      timeout: cdk.Duration.minutes(5),
      layers: [sharpLayer],
      bundling: {
        externalModules: ['sharp']
      }
    })

    // Lambda #4: Poll processing status
    const getStatusLambda = new nodejs.NodejsFunction(this, 'GetStatusLambda', {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'handler',
      entry: path.join(__dirname, '../../lambda-functions/get-status/index.ts'),
      environment: {
        PROCESSING_STATUS_TABLE_NAME: processingStatusTable.tableName
      },
      timeout: cdk.Duration.seconds(30)
    })

    // Lambda #5: Get image data
    const getImageLambda = new nodejs.NodejsFunction(this, 'GetImageLambda', {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'handler',
      entry: path.join(__dirname, '../../lambda-functions/get-image-data/index.ts'),
      environment: {
        PROCESSED_BUCKET_NAME: processedBucket.bucketName,
        SOURCE_BUCKET_NAME: sourceBucket.bucketName,
        IMAGES_TABLE_NAME: imagesTable.tableName
      }
    })

    // === IAM PERMISSIONS ===

    // Lambda #1 permissions
    sourceBucket.grantPut(generatePresignedUrlLambda) // Generate presigned URLs
    imagesTable.grantWriteData(generatePresignedUrlLambda)
    processingStatusTable.grantWriteData(generatePresignedUrlLambda)

    // Lambda #2 permissions
    imagesTable.grantWriteData(handleS3EventsLambda)
    processingStatusTable.grantWriteData(handleS3EventsLambda)
    processingQueue.grantSendMessages(handleS3EventsLambda)

    // Lambda #3 permissions
    sourceBucket.grantRead(processImageLambda)
    processedBucket.grantWrite(processImageLambda)
    imagesTable.grantReadWriteData(processImageLambda)
    processingStatusTable.grantReadWriteData(processImageLambda)

    // Lambda #4 permissions
    processingStatusTable.grantReadData(getStatusLambda)

    // Lambda #5 permissions (get-image-data)
    imagesTable.grantReadData(getImageLambda)
    sourceBucket.grantRead(getImageLambda)
    processedBucket.grantRead(getImageLambda)

    // === EVENT SOURCES ===

    // Connect S3 bucket to Lambda #2 (S3 upload events)
    sourceBucket.addEventNotification(s3.EventType.OBJECT_CREATED, new s3n.LambdaDestination(handleS3EventsLambda))

    // Connect SQS queue to Lambda #3 (process images)
    processImageLambda.addEventSource(
      new eventsources.SqsEventSource(processingQueue, {
        batchSize: 1 // Process one image at a time
      })
    )

    // === API GATEWAY ===

    const api = new apigateway.RestApi(this, 'ImageProcessingApi', {
      restApiName: 'Image Processing API',
      description: 'API for image processing pipeline',
      defaultCorsPreflightOptions: {
        allowOrigins: apigateway.Cors.ALL_ORIGINS,
        allowMethods: apigateway.Cors.ALL_METHODS
      }
    })

    const images = api.root.addResource('images')

    const uploadUrl = images.addResource('upload-url')
    uploadUrl.addMethod('POST', new apigateway.LambdaIntegration(generatePresignedUrlLambda))

    const imagesWithId = images.addResource('{imageId}')
    imagesWithId.addMethod('GET', new apigateway.LambdaIntegration(getImageLambda))

    const statusResource = imagesWithId.addResource('status')
    statusResource.addMethod('GET', new apigateway.LambdaIntegration(getStatusLambda))

    // === OUTPUTS ===

    new cdk.CfnOutput(this, 'ApiGatewayUrl', {
      value: api.url,
      description: 'URL of the API Gateway'
    })

    new cdk.CfnOutput(this, 'SourceBucketName', {
      value: sourceBucket.bucketName,
      description: 'Name of the source S3 bucket'
    })

    new cdk.CfnOutput(this, 'ProcessedBucketName', {
      value: processedBucket.bucketName,
      description: 'Name of the processed images S3 bucket'
    })
  }
}

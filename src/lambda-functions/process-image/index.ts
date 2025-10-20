import { SQSEvent } from 'aws-lambda'
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import sharp from 'sharp'

const s3Client = new S3Client({})
const dynamoClient = new DynamoDBClient({})
const docClient = DynamoDBDocumentClient.from(dynamoClient)

const SOURCE_BUCKET_NAME = process.env.SOURCE_BUCKET_NAME!
const PROCESSED_BUCKET_NAME = process.env.PROCESSED_BUCKET_NAME!
const IMAGES_TABLE_NAME = process.env.IMAGES_TABLE_NAME!
const PROCESSING_STATUS_TABLE_NAME = process.env.PROCESSING_STATUS_TABLE_NAME!

export const handler = async (event: SQSEvent): Promise<void> => {
  try {
    console.log('SQS Event:', JSON.stringify(event, null, 2))

    for (const record of event.Records) {
      try {
        const message = JSON.parse(record.body)
        const { imageId, objectKey, bucketName } = message

        console.log(`Processing image: ${imageId} with key: ${objectKey}`)

        const getObjectResponse = await s3Client.send(
          new GetObjectCommand({
            Bucket: bucketName,
            Key: objectKey
          })
        )

        if (!getObjectResponse.Body) {
          throw new Error(`Failed to download image: ${objectKey}`)
        }

        const imageBuffer = Buffer.from(await getObjectResponse.Body.transformToByteArray())

        // AWS: треба перевіряти який є формат і сайз файлу перед обробкою
        const processedImageBuffer = await sharp(imageBuffer)
          .resize(400, 400, {
            fit: 'inside',
            withoutEnlargement: true
          })
          .jpeg({
            quality: 90,
            progressive: true
          })
          .toBuffer()

        const originalFileName = objectKey.split('/')[1]
        const fileNameWithoutExt = originalFileName.split('.')[0]
        const processedObjectKey = `${imageId}/processed-${fileNameWithoutExt}.jpg`

        await s3Client.send(
          new PutObjectCommand({
            Bucket: PROCESSED_BUCKET_NAME,
            Key: processedObjectKey,
            Body: processedImageBuffer,
            ContentType: 'image/jpeg',
            Metadata: {
              originalImageId: imageId,
              processedAt: new Date().toISOString()
            }
          })
        )

        await docClient.send(
          new UpdateCommand({
            TableName: IMAGES_TABLE_NAME,
            Key: {
              ImageId: imageId
            },
            UpdateExpression: 'SET ProcessedObjectKey = :processedKey, ProcessedAt = :processedAt',
            ExpressionAttributeValues: {
              ':processedKey': processedObjectKey,
              ':processedAt': new Date().toISOString()
            }
          })
        )

        await docClient.send(
          new UpdateCommand({
            TableName: PROCESSING_STATUS_TABLE_NAME,
            Key: {
              ImageId: imageId
            },
            UpdateExpression: 'SET ProcessingStatus = :status, UpdatedAt = :updatedAt, CompletedAt = :completedAt',
            ExpressionAttributeValues: {
              ':status': 'Success',
              ':updatedAt': new Date().toISOString(),
              ':completedAt': new Date().toISOString()
            }
          })
        )

        console.log(`Successfully processed image: ${imageId}`)
      } catch (error) {
        console.error('Error processing SQS record:', error)

        let imageId = 'unknown'
        try {
          const message = JSON.parse(record.body)
          imageId = message.imageId
        } catch (parseError) {
          console.error('Could not parse SQS message for error reporting')
        }

        try {
          await docClient.send(
            new UpdateCommand({
              TableName: PROCESSING_STATUS_TABLE_NAME,
              Key: {
                ImageId: imageId
              },
              UpdateExpression: 'SET ProcessingStatus = :status, UpdatedAt = :updatedAt, ErrorMessage = :error',
              ExpressionAttributeValues: {
                ':status': 'Failure',
                ':updatedAt': new Date().toISOString(),
                ':error': error instanceof Error ? error.message : 'Unknown processing error'
              }
            })
          )
        } catch (updateError) {
          console.error(`Failed to update error status for ImageId ${imageId}:`, updateError)
        }

        throw error
      }
    }
  } catch (error) {
    console.error('Error processing SQS event:', error)
    throw error
  }
}

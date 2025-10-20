import { S3Event } from 'aws-lambda'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs'
const dynamoClient = new DynamoDBClient({})
const docClient = DynamoDBDocumentClient.from(dynamoClient)
const sqsClient = new SQSClient({})

const IMAGES_TABLE_NAME = process.env.IMAGES_TABLE_NAME!
const PROCESSING_STATUS_TABLE_NAME = process.env.PROCESSING_STATUS_TABLE_NAME!
const PROCESSING_QUEUE_URL = process.env.PROCESSING_QUEUE_URL!

export const handler = async (event: S3Event): Promise<void> => {
  try {
    console.log('S3 Event:', JSON.stringify(event, null, 2))

    for (const record of event.Records) {
      const bucketName = record.s3.bucket.name
      const objectKey = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '))

      console.log(`Processing object: ${objectKey} from bucket: ${bucketName}`)

      const imageId = objectKey.split('/')[0]

      if (!imageId) {
        console.error(`Cannot extract ImageId from object key: ${objectKey}`)
        continue
      }

      // AWS: на цьому етапі ми створюємо запис в таблиці IMAGES_TABLE_NAME а не в generate-presigned-url
      try {
        await docClient.send(
          new UpdateCommand({
            TableName: IMAGES_TABLE_NAME,
            Key: {
              ImageId: imageId
            },
            UpdateExpression: 'SET UploadedAt = :uploadedAt',
            ExpressionAttributeValues: {
              ':uploadedAt': new Date().toISOString()
            }
          })
        )

        await docClient.send(
          new UpdateCommand({
            TableName: PROCESSING_STATUS_TABLE_NAME,
            Key: {
              ImageId: imageId
            },
            UpdateExpression: 'SET ProcessingStatus = :status, UpdatedAt = :updatedAt',
            ExpressionAttributeValues: {
              ':status': 'Processing',
              ':updatedAt': new Date().toISOString()
            }
          })
        )

        const message = {
          imageId: imageId,
          objectKey: objectKey,
          bucketName: bucketName,
          timestamp: new Date().toISOString()
        }

        await sqsClient.send(
          new SendMessageCommand({
            QueueUrl: PROCESSING_QUEUE_URL,
            MessageBody: JSON.stringify(message),
            MessageAttributes: {
              ImageId: {
                StringValue: imageId,
                DataType: 'String'
              }
            }
          })
        )

        console.log(`Successfully processed upload for ImageId: ${imageId}`)
      } catch (error) {
        console.error(`Error processing ImageId ${imageId}:`, error)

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
                ':error': error instanceof Error ? error.message : 'Unknown error'
              }
            })
          )
        } catch (updateError) {
          console.error(`Failed to update error status for ImageId ${imageId}:`, updateError)
        }
      }
    }
  } catch (error) {
    console.error('Error processing S3 event:', error)
    throw error
  }
}
